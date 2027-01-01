import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { Minimatch } from "minimatch";
import ts from "typescript";

import type { RepositoryOwner } from "#src/features/architecture/index.js";
import { featurePublicEntryPaths, packageFeatureEntries, resolveRepositoryOwner } from "#src/features/architecture/index.js";
import { isTechnicalSelectionBoundary } from "#src/features/repository/domain/path-selection.js";
import { exportBindings } from "#src/features/repository/infrastructure/observation/export-bindings.js";
import { exportSurface } from "#src/features/repository/infrastructure/observation/export-surface.js";
import { factorySummaries, factorySummaryRecognizerSource } from "#src/features/repository/infrastructure/observation/factory-summaries.js";
import type { createImportFactsCache } from "#src/features/repository/infrastructure/observation/import-facts-cache.js";
import type { FactorySummary, ImportFact, SyntaxFacts } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";
import { collectPackageContractFacts } from "#src/features/repository/infrastructure/observation/package-contract-facts.js";
import { hasNamedFeatureExport } from "#src/features/repository/infrastructure/observation/package-feature-entry.js";
import { requestOperationRecognizerSource } from "#src/features/repository/infrastructure/observation/request-operations.js";
import { workspaceNodeForPath } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";
import { createWorkspaceResolver } from "#src/features/repository/infrastructure/observation/workspace-resolver.js";
import type { ResolverOptions, Resolution } from "#src/features/repository/infrastructure/observation/workspace-resolver.types.js";
import { getRuleControl } from "#src/features/rules/controls.js";

interface Options extends ResolverOptions {
  projects: NonNullable<ResolverOptions["projects"]>;
  projectErrors?: readonly { workspaceId?: string; project?: string }[];
  cacheDirectory?: string;
  resolver?: ReturnType<typeof createWorkspaceResolver>;
  previous?: {
    edges: Map<string, Edge[]>;
    features: Map<string, WorkspaceGraph["featureFiles"][number]>;
    declarations?: Readonly<Record<string, FactorySummary[]>>;
    contracts?: ContractFacts;
  };
}
interface Edge extends ImportFact, Resolution {
  path: string; host: string; fromWorkspaceId: string; fromOwner: RepositoryOwner | null;
  testOnly: boolean; toolingConfig: boolean; runtime: "erased" | "value" | "unknown";
  typeResolution?: Resolution; runtimeReason?: string; dynamicLoadReview?: { reason: string };
  targetDeclarations?: FactorySummary[]; composition?: true; observationOnly?: true;
}

const typeDeclaration = /\.d\.[cm]?ts$/;
const literalText = (node: ts.Node) => ts.isStringLiteralLike(node) ? node.text : null;
const typeOnlyBindings = (clause?: ts.ImportClause) => clause?.isTypeOnly || !clause?.name && clause?.namedBindings && ts.isNamedImports(clause.namedBindings) &&
  clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((element) => element.isTypeOnly);

function importedNames(node: ts.Node) {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause || clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) return null;
    const names = clause.name ? ["default"] : [];
    if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      names.push(...clause.namedBindings.elements.map((element) => (element.propertyName ?? element.name).text));
    }
    return names;
  }
  if (ts.isExportDeclaration(node)) {
    if (!node.exportClause || !ts.isNamedExports(node.exportClause)) return null;
    return node.exportClause.elements.map((element) => (element.propertyName ?? element.name).text);
  }
  if (ts.isImportTypeNode(node)) {
    let qualifier = node.qualifier;
    if (!qualifier) return null;
    while (ts.isQualifiedName(qualifier)) qualifier = qualifier.left;
    return [qualifier.text];
  }
  return null;
}

function viteGlobFact(node: ts.CallExpression, sourceFile: ts.SourceFile): ImportFact | null {
  const expression = node.expression;
  if (!ts.isPropertyAccessExpression(expression) || expression.name.text !== "glob" ||
      !ts.isMetaProperty(expression.expression) || expression.expression.keywordToken !== ts.SyntaxKind.ImportKeyword ||
      expression.expression.name.text !== "meta") return null;
  const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  const [pattern, options] = node.arguments;
  const patterns = pattern && ts.isArrayLiteralExpression(pattern)
    ? pattern.elements.map(literalText)
    : pattern ? [literalText(pattern)] : [];
  const fact: ImportFact = { specifier: patterns.length === 1 ? patterns[0] : null, form: "vite-glob", kind: "value",
    line: location.line + 1, column: location.character + 1 };
  if (!patterns.length || patterns.some((value) => value === null)) {
    return { ...fact, unknown: "Vite glob patterns must be static string literals." };
  }
  const properties = options && ts.isObjectLiteralExpression(options) ? options.properties : [];
  const entries = new Map<string, ts.Expression>();
  for (const property of properties) {
    if (ts.isPropertyAssignment(property) && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))) {
      entries.set(property.name.text, property.initializer);
    }
  }
  const optionText = (name: string) => entries.has(name) ? literalText(entries.get(name)!) : null;
  const eager = entries.get("eager")?.kind === ts.SyntaxKind.TrueKeyword;
  const query = optionText("query");
  const legacyAssetGlob = entries.size === 2 && query === "?url&no-inline";
  const eagerAssetGlob = entries.size === 3 && eager && (query === "?url" || query === "?url&no-inline");
  const eagerModuleGlob = entries.size === 2 && eager;
  if (node.questionDotToken || expression.questionDotToken || node.arguments.length !== 2 ||
      entries.size !== properties.length || optionText("import") !== "default" ||
      !(legacyAssetGlob || eagerAssetGlob || eagerModuleGlob)) {
    return { ...fact, unknown: "Vite glob recognition requires static eager/default or asset URL options (?url or ?url&no-inline)." };
  }
  return { ...fact, globPatterns: patterns.filter((value) => value !== null), globMode: eagerModuleGlob ? "module" : "asset",
    globQuery: eagerModuleGlob ? null : query!.slice(1) };
}

function reviewedDynamicLoadIndex(config: Options["config"]) {
  const entries = config?.tooling?.reviewedDynamicLoads;
  if (!entries) return new Map<string, {code: string; reason: string}>();
  return new Map(entries.flatMap((entry) => entry && typeof entry.path === "string" && Number.isInteger(entry.line) &&
    Number.isInteger(entry.column) && typeof entry.code === "string" && typeof entry.reason === "string"
    ? [[JSON.stringify([entry.path, entry.line, entry.column]), { code: entry.code, reason: entry.reason }]]
    : []));
}

function importsInFile(source: string, filename: string, scriptKind: ts.ScriptKind): SyntaxFacts & { errors: ContractFacts["errors"] } {
  const sourceFile = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind);
  const imports: ImportFact[] = [];
  const bindings = exportBindings(sourceFile);
  const surfaces = exportSurface(sourceFile, bindings);
  let unsafeRequireBinding = false;
  const requireAliases = new Set<string>();
  const createRequireAliases = new Set<string>();
  const moduleNamespaceAliases = new Set<string>();
  const isModuleBuiltin = (specifier: string | null) => specifier === "node:module" || specifier === "module";
  const isImportMetaUrl = (node: ts.Node) => ts.isPropertyAccessExpression(node) && node.name.text === "url" &&
    ts.isMetaProperty(node.expression) && node.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
    node.expression.name.text === "meta";
  const isCreateRequireCall = (node?: ts.Node) => node && ts.isCallExpression(node) && node.arguments.length === 1 && isImportMetaUrl(node.arguments[0]) &&
    (ts.isIdentifier(node.expression) && createRequireAliases.has(node.expression.text) ||
      ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "createRequire" &&
      ts.isIdentifier(node.expression.expression) && moduleNamespaceAliases.has(node.expression.expression.text));
  const hasRequireBinding = (name: ts.BindingName): boolean => {
    if (ts.isIdentifier(name)) return name.text === "require";
    return name.elements?.some((element) => ts.isBindingElement(element) && hasRequireBinding(element.name)) ?? false;
  };
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || statement.importClause?.isTypeOnly || !isModuleBuiltin(literalText(statement.moduleSpecifier))) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (!element.isTypeOnly && (element.propertyName ?? element.name).text === "createRequire") createRequireAliases.add(element.name.text);
      }
    } else if (bindings && ts.isNamespaceImport(bindings)) {
      moduleNamespaceAliases.add(bindings.name.text);
    }
  }
  const isAnchoredRequire = (node: ts.Node) => ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
    ts.isVariableDeclarationList(node.parent) && (node.parent.flags & ts.NodeFlags.Const) !== 0 &&
    ts.isVariableStatement(node.parent.parent) && node.parent.parent.parent === sourceFile && isCreateRequireCall(node.initializer);
  const collectBindings = (node: ts.Node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
        node.name && hasRequireBinding(node.name) && !isAnchoredRequire(node)) unsafeRequireBinding = true;
    if ((ts.isImportClause(node) || ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) &&
        node.name?.text === "require") unsafeRequireBinding = true;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isIdentifier(node.initializer) && node.initializer.text === "require") requireAliases.add(node.name.text);
    ts.forEachChild(node, collectBindings);
  };
  collectBindings(sourceFile);
  const forwards = bindings.forNode;
  const add = (node: ts.Node, expression: ts.Node | undefined, form: ImportFact["form"], kind: ImportFact["kind"] = "value", reason?: string, inlineTypes = false) => {
    const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const specifier = expression ? literalText(expression) : null;
    const unknown = reason ?? (specifier === null ? "Computed module specifier is outside static recognition." : null);
    const forwarded = forwards(node);
    const surface = surfaces(node);
    imports.push({ specifier, form, ...(forwarded ? { forwarded } : {}), ...(surface ? { surface } : {}), kind: typeDeclaration.test(filename) ? "type" : kind,
      importedNames: importedNames(node),
      line: location.line + 1, column: location.character + 1,
      ...(inlineTypes ? { inlineTypes: true } : {}),
      ...(unknown ? { unknown } : {}),
      ...(unknown && ts.isCallExpression(node) ? { code: node.getText(sourceFile) } : {}) });
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) add(node, node.moduleSpecifier, "import", typeOnlyBindings(node.importClause) ? "type" : "value", undefined,
      Boolean(typeOnlyBindings(node.importClause) && !node.importClause?.isTypeOnly));
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const onlyTypes = node.isTypeOnly || node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every((element) => element.isTypeOnly);
      add(node, node.moduleSpecifier, "re-export", onlyTypes ? "type" : "value", undefined, Boolean(onlyTypes && !node.isTypeOnly));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node, node.argument.literal, "import", "type");
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node, node.moduleReference.expression, "require", node.isTypeOnly ? "type" : "value");
    else if (ts.isCallExpression(node)) {
      const glob = viteGlobFact(node, sourceFile);
      if (glob) imports.push(glob);
      else if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node, node.arguments[0], "dynamic-import");
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
        add(node, node.arguments[0], "require", "value", unsafeRequireBinding ? "The require identifier is locally bound; no global CJS resolution is inferred." : undefined);
      } else if (ts.isIdentifier(node.expression) && requireAliases.has(node.expression.text)) {
        add(node, node.arguments[0], "require", "value", "Aliased require calls are outside static recognition.");
      } else if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "require") {
        add(node, node.arguments[0], "require", "value", "Member loader calls such as module.require are outside static recognition.");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { imports, declarations: factorySummaries(sourceFile), errors: (sourceFile as ts.SourceFile & {parseDiagnostics: readonly ts.Diagnostic[]}).parseDiagnostics.map((diagnostic) => ({
    stage: "workspace-imports", code: "parse-error", field: filename,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
  })) };
}

function expandViteGlobFacts(imports: ImportFact[], importer: string, moduleFiles: string[], assetFiles: string[]) {
  const directory = path.posix.dirname(importer);
  return imports.flatMap((fact) => {
    if (fact.form !== "vite-glob" || fact.unknown) return [fact];
    const matches = new Set<string>();
    const candidates = fact.globMode === "module" ? moduleFiles : assetFiles;
    for (const pattern of fact.globPatterns ?? []) {
      if (pattern.startsWith("!")) return [{ ...fact, unknown: "Negative Vite glob patterns are outside static recognition." }];
      if (!pattern.startsWith("./") && !pattern.startsWith("../") || pattern.includes("\\")) {
        return [{ ...fact, unknown: "Only relative Vite glob patterns are statically recognized." }];
      }
      const normalized = path.posix.join(directory, pattern);
      if (normalized === ".." || normalized.startsWith("../")) {
        return [{ ...fact, unknown: "Vite glob pattern escapes the repository." }];
      }
      try {
        const matcher = new Minimatch(normalized);
        for (const file of candidates) if (matcher.match(file)) matches.add(file);
      } catch {
        return [{ ...fact, unknown: `Vite glob pattern ${JSON.stringify(pattern)} is invalid.` }];
      }
    }
    if (!matches.size) return [{ ...fact, unknown: "Vite glob pattern matched no inventoried files." }];
    const { form, kind, line, column, globMode, globQuery } = fact;
    return [...matches].sort().map((target) => {
      const relative = path.posix.relative(directory, target);
      return { form, kind, line, column,
        specifier: `${relative.startsWith("../") ? relative : `./${relative}`}${globMode === "asset" ? `?${globQuery}` : ""}` };
    });
  });
}

const importFactsRecognizerDigest = createHash("sha256").update([
  importsInFile.toString(), exportBindings.toString(), exportSurface.toString(), factorySummaryRecognizerSource(), requestOperationRecognizerSource(),
  importedNames.toString(), viteGlobFact.toString(), typeDeclaration.toString(), literalText.toString(), typeOnlyBindings.toString(),
].join("\0")).digest("hex");

type ContractFacts = ReturnType<typeof collectPackageContractFacts>;
interface WorkspaceGraph {
  apiVersion: "monoatlas.workspace-graph/v1";
  adapterVersion: 1;
  nodes: Options["inventory"]["nodes"];
  edges: Edge[];
  featureFiles: { path: string; workspaceId: string; moduleEntry?: boolean; hasNamedExport?: boolean; infrastructureOwner?: string }[];
  declarations: Record<string, FactorySummary[]>;
  manifests: {
    fromWorkspaceId: string; toWorkspaceId: string | null;
    name: string; range: string; kind: string; manifest: string | null;
  }[];
  errors: ContractFacts["errors"];
  packageContractFacts: ContractFacts;
  externalPackages?: NonNullable<Options["config"]>["model"]["externalPackages"];
  unknown: (Edge | ContractFacts["unknown"][number])[];
  prerequisites: (ContractFacts["prerequisites"][number] | {
    stage: string; code: string; field: string; line: number;
    specifier: string | null; message: string; conditions: string[];
  })[];
  projects: Pick<Options["projects"][number], "path" | "workspaceId" | "owner" | "references">[];
  cache?: ReturnType<typeof createImportFactsCache>["stats"];
}

function testHelperPaths(inventory: Options["inventory"]) {
  const helperRoles = new Set(["support", "fixture", "setup"]);
  return new Set(inventory.files.filter((file) => file.testOnly && !file.toolingConfig &&
    helperRoles.has(inventory.testingFiles?.get(file.path)?.role ?? "")).map((file) => file.path));
}

/**
 * Follow the runtime imports of selected test entrypoints through declared helpers.
 * A helper reached in ordinary Node retains its ordinary resolution evidence.
 */
function observeTestHelperResolution(edges: Edge[], helperPaths: Set<string>, inventory: Options["inventory"],
  resolver: ReturnType<typeof createWorkspaceResolver>) {
  if (!helperPaths.size) return;
  const testEntries = new Set(inventory.files.filter((file) => file.executesTypeScript).map((file) => file.path));
  if (!testEntries.size) return;

  const testReach = new Set<string>();
  const nodeReach = new Set<string>();
  const helperEdges = new Map<string, Edge[]>();
  const follow = (edge: Edge, reached: Set<string>) => {
    const target = edge.sourceTarget ?? edge.target;
    if (target && helperPaths.has(target)) reached.add(target);
  };
  for (const edge of edges) {
    if (edge.host !== "node" || edge.runtime !== "value" || !edge.via || edge.status === "blocked") continue;
    if (helperPaths.has(edge.path)) {
      const outgoing = helperEdges.get(edge.path) ?? [];
      outgoing.push(edge);
      helperEdges.set(edge.path, outgoing);
    } else if (testEntries.has(edge.path) && edge.testOnly && edge.via === "relative" && edge.status === "resolved") {
      follow(edge, testReach);
    } else {
      follow(edge, nodeReach);
    }
  }
  // Keep the ordinary path even when an import's emitted target is missing.
  for (const helper of nodeReach) {
    for (const edge of helperEdges.get(helper) ?? []) follow(edge, nodeReach);
  }
  for (const helper of testReach) {
    for (const edge of helperEdges.get(helper) ?? []) {
      if (edge.via !== "relative") continue;
      if (edge.status === "resolved") {
        follow(edge, testReach);
      } else if (edge.sourceTarget) {
        const resolution = resolver.resolve({ ...edge, kind: "value", reachedByTypeScriptTestRunner: true });
        if (resolution.status !== "resolved" || resolution.sourceMode !== "typescript-test-runner" ||
            resolution.target !== edge.sourceTarget) continue;
        follow(edge, testReach);
        if (!nodeReach.has(helper)) {
          edge.status = resolution.status;
          edge.target = resolution.target;
          edge.sourceMode = resolution.sourceMode;
          delete edge.reason;
        }
      }
    }
  }
}

/** Adapter facts retain unknown candidates instead of inventing resolved edges. */
export function observeWorkspaceImportsWith(useCreateImportFactsCache: typeof createImportFactsCache, { root, config, inventory, projects, projectErrors = [], resolverContext, cacheDirectory, resolver: suppliedResolver, previous }: Options): WorkspaceGraph {
  const resolver = suppliedResolver ?? createWorkspaceResolver({ root, config, inventory, projects, resolverContext });
  const dynamicLoadReviews = reviewedDynamicLoadIndex(config);
  const clientWorkspaces = new Set((config?.model?.applications ?? [])
    .filter(app => app.profile?.id === "react-client" && app.support === "architecture").map(app => app.workspaceId));
  const serverWorkspaces = new Set((config?.model?.applications ?? [])
    .filter((application) => application.profile?.id === "node-server").map((application) => application.workspaceId));
  const cache = useCreateImportFactsCache({ root, ...(cacheDirectory ? { cacheDirectory } : {}),
    recognizerDigest: importFactsRecognizerDigest, typescriptVersion: ts.version });
  const featureWorkspaceIds = new Set<string>();
  const moduleEntries = new Set<string>();
  const declaredEntries = new Set<string>();
  for (const app of config?.model?.applications ?? []) {
    if (app.support !== "architecture") continue;
    const entries = app.architecture?.profile === "module-layered" ? [app.architecture.entries.public] :
      getRuleControl({ ...(config?.model.tooling.rules as Record<string, unknown>), ...app.rules }, "BOUNDARY-007").options.entrypoints as string[] | undefined;
    for (const unit of app.units) for (const entry of featurePublicEntryPaths(unit.path, entries)) {
      moduleEntries.add(entry);
      if (app.namedExports) declaredEntries.add(entry);
    }
  }
  const featureFiles: { path: string; workspaceId: string; moduleEntry?: boolean; hasNamedExport?: boolean; infrastructureOwner?: string }[] = [];
  const declarations: Record<string, FactorySummary[]> = {};
  for (const node of inventory.nodes) {
    const policy = node.packagePolicy;
    if (!policy?.enabled || !["layered", "feature-layered"].includes(policy.layout)) continue;
    featureWorkspaceIds.add(node.id);
    for (const feature of Object.keys(policy.features ?? {})) {
      for (const entry of packageFeatureEntries(policy, feature)) {
        declaredEntries.add(path.posix.join(node.root, entry));
      }
    }
  }
  const edges: Edge[] = [];
  const errors: ContractFacts["errors"] = [];
  const assetPaths = inventory.assetFiles ?? [];
  const modulePaths = [...inventory.files.map(({ path: filename }) => filename), ...assetPaths];
  // Discovery chooses lint subjects, but a resolved import is still an input to
  // graph-dependent checks even when Git excludes that target from discovery.
  const pending = [...inventory.files];
  const subjects = new Set(pending.map((file) => file.path));
  const helperPaths = testHelperPaths(inventory);
  const queued = new Set<string>();
  const realRoot = fs.realpathSync(root);
  const enqueueTargets = (newEdges: readonly Edge[], importer: (typeof pending)[number]) => {
    for (const edge of newEdges) {
      const target = edge.sourceTarget ?? edge.target;
      const key = `${target}\0${edge.host}`;
      if (!target || subjects.has(target) || queued.has(key) ||
          (edge.installedManifest && !edge.toWorkspaceId) || !/\.[cm]?[jt]sx?$/.test(target) ||
          path.isAbsolute(target) || target === ".." || target.startsWith("../") || isTechnicalSelectionBoundary(target)) continue;
      const node = workspaceNodeForPath(inventory, target);
      if (!node?.managed) continue;
      const absolute = path.resolve(root, target);
      try {
        const real = fs.realpathSync(absolute);
        const relative = path.relative(realRoot, real);
        if (real !== path.resolve(realRoot, target) || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.statSync(real).isFile()) continue;
      } catch { continue; }
      const location = config ? resolveRepositoryOwner(config.model, target) : null;
      queued.add(key);
      const host = edge.host === "browser" ? "browser" : "node";
      pending.push({ ...importer, path: target, workspaceId: node.id, owner: location?.owner ?? node.owner,
        role: location?.role, toolingConfig: false, host, hosts: [host] });
    }
  };
  const observeFile = (file: (typeof pending)[number]) => {
    // Test helper resolutions also depend on entrypoints that may have changed.
    const unchanged = helperPaths.has(file.path) ? undefined : previous?.edges.get(file.path);
    if (unchanged) {
      for (const edge of unchanged) edges.push(edge);
      enqueueTargets(unchanged, file);
      const feature = previous?.features.get(file.path);
      if (feature) featureFiles.push(feature);
      const summaries = previous?.declarations?.[file.path];
      if (summaries) declarations[file.path] = summaries;
      return;
    }
    let parsed;
    try {
      const source = fs.readFileSync(path.resolve(root, file.path), "utf8");
      const infrastructureOwner = clientWorkspaces.has(file.workspaceId) && file.role === "infrastructure" &&
        file.owner?.kind === "business-unit" ? file.owner.unitId : undefined;
      if (subjects.has(file.path) && (featureWorkspaceIds.has(file.workspaceId) || moduleEntries.has(file.path) || infrastructureOwner) && !file.testOnly && !file.toolingConfig) {
        featureFiles.push({ path: file.path, workspaceId: file.workspaceId, ...(infrastructureOwner ? { infrastructureOwner } : {}),
          ...(moduleEntries.has(file.path) ? { moduleEntry: true } : {}),
          ...(declaredEntries.has(file.path) ? { hasNamedExport: hasNamedFeatureExport(file.path, source) } : {}) });
      }
      const scriptKind = (ts as typeof ts & {getScriptKindFromFileName(path: string): ts.ScriptKind}).getScriptKindFromFileName(file.path);
      const cached = cache?.get({ relativePath: file.path, scriptKind, source });
      if (cached?.facts) parsed = { ...cached.facts, errors: [] };
      else {
        parsed = importsInFile(source, file.path, scriptKind);
        if (cache && parsed.errors.length === 0) cache.set(cached.key, { imports: parsed.imports, declarations: parsed.declarations });
      }
    }
    catch (error) { errors.push({ stage: "workspace-imports", code: "read-error", field: file.path, message: error instanceof Error ? error.message : String(error) }); return; }
    errors.push(...parsed.errors);
    if (parsed.errors.length) return;
    declarations[file.path] = parsed.declarations;
    const sourceProjects = resolver.projectsForFile(path.resolve(root, file.path));
    const unavailable = sourceProjects.length ? [] : projectErrors.filter((error) => error.workspaceId
      ? error.workspaceId === file.workspaceId
      : error.project && (file.path === path.posix.dirname(error.project) || file.path.startsWith(`${path.posix.dirname(error.project)}/`)));
    const modes = new Set(sourceProjects.map((project) => project.options.verbatimModuleSyntax === true));
    const projectFailure = unavailable.length ? `TypeScript project discovery is incomplete for this owner: ${unavailable.map(({ project }) => project).join(", ")}. Import resolution is unknown, not evidence of a missing dependency.` : null;
    const imports = expandViteGlobFacts(parsed.imports, file.path, modulePaths, assetPaths);
    const firstEdge = edges.length;
    const appendImportEdge = (host: typeof file.host, fact: (typeof imports)[number]) => {
      const runtime = fact.kind === "value" ? "value" : !fact.inlineTypes || typeDeclaration.test(file.path) ? "erased"
        : modes.size !== 1 ? "unknown" : modes.has(true) ? "value" : "erased";
      const resolution: Resolution = fact.unknown || projectFailure ? { status: "unknown", reason: fact.unknown ?? projectFailure, conditions: [] }
        : resolver.resolve({ ...file, ...fact, kind: runtime === "value" ? "value" : fact.kind, host });
      const typeResolution = !projectFailure && fact.kind === "type" && runtime === "value" ? resolver.resolve({ ...file, ...fact, host }) : null;
      if (config && resolution.sourceTarget && !resolution.sourceTarget.startsWith("..")) resolution.toOwner = resolveRepositoryOwner(config.model, resolution.sourceTarget).owner ?? resolution.toOwner;
      const { code, importedNames, ...edgeFact } = fact;
      const dynamicLoad = code !== undefined && ["dynamic-import", "require"].includes(fact.form) && resolution.status === "unknown";
      const review = dynamicLoad && !projectFailure ? dynamicLoadReviews.get(JSON.stringify([file.path, fact.line, fact.column])) : undefined;
      const reviewMatchesCall = Boolean(review && review.code === code);
      edges.push({ ...edgeFact, ...resolution, ...(!subjects.has(file.path) ? { observationOnly: true as const } : {}), ...(dynamicLoad ? { code } : {}), ...(!reviewMatchesCall ? {} : { dynamicLoadReview: { reason: review!.reason } }),
        ...(file.role === "composition" ? { composition: true as const } : {}),
        ...((serverWorkspaces.has(file.workspaceId) || featureWorkspaceIds.has(file.workspaceId) || resolution.sourceTarget || resolution.toWorkspaceId) && importedNames !== undefined ? { importedNames } : {}),
        runtime, ...(typeResolution ? { typeResolution } : {}), ...(runtime === "unknown" ? { runtimeReason: "Inline type modifiers need an unambiguous compiler emit mode; verbatimModuleSyntax can retain an empty runtime import/re-export." } : {}),
        path: file.path, host, fromWorkspaceId: file.workspaceId, fromOwner: file.owner,
        testOnly: file.testOnly, toolingConfig: file.toolingConfig === true });
    };
    for (const host of file.hosts ?? [file.host]) for (const fact of imports) appendImportEdge(host, fact);
    enqueueTargets(edges.slice(firstEdge), file);
  };
  for (const file of pending) observeFile(file);
  observeTestHelperResolution(edges, helperPaths, inventory, resolver);
  for (const edge of edges) {
    delete edge.targetDeclarations;
    const target = edge.sourceTarget ?? edge.target;
    const summaries = target && declarations[target];
    if (summaries) {
      const names = edge.importedNames;
      const matching = names ? summaries.filter(item => names.includes(item.exported)) : summaries;
      if (matching.length) edge.targetDeclarations = matching;
    }
  }
  const manifestEdges = inventory.nodes.flatMap((node) => (["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const).flatMap((kind) =>
    Object.entries(node.manifest[kind] ?? {}).map(([name, range]) => ({ fromWorkspaceId: node.id,
      toWorkspaceId: inventory.nodes.find((target) => target.manifest.name === name)?.id ?? null,
      name, range, kind, manifest: node.manifestPath }))));
  const packageContractFacts = previous?.contracts ?? collectPackageContractFacts({ root, inventory, resolver });
  return { apiVersion: "monoatlas.workspace-graph/v1", featureFiles, declarations, adapterVersion: 1,
    nodes: inventory.nodes, edges, manifests: manifestEdges, errors: [...errors, ...packageContractFacts.errors], packageContractFacts,
    ...(config?.model?.externalPackages === undefined ? {} : { externalPackages: structuredClone(config.model.externalPackages) }),
    unknown: [...edges.filter((edge) => edge.status === "unknown" || edge.runtime === "unknown"), ...packageContractFacts.unknown],
    prerequisites: [...edges.filter((edge) => ["missing-artifact", "unresolved"].includes(edge.status)).map((edge) => ({ stage: "workspace-resolver",
      code: edge.status, field: edge.path, line: edge.line, specifier: edge.specifier, message: edge.reason ?? "The module target could not be resolved.", conditions: edge.conditions })),
      ...packageContractFacts.prerequisites],
    projects: projects.map((project) => ({ path: project.path, workspaceId: project.workspaceId, owner: project.owner, references: project.references })),
    ...(cache ? { cache: { ...cache.stats } } : {}),
  };
}
