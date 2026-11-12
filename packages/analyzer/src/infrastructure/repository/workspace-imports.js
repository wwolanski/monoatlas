import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import ts from "typescript";
import { createWorkspaceResolver } from "#src/infrastructure/repository/workspace-resolver.js";
import { resolveRepositoryOwner } from "#src/domain/architecture/repository-model.js";
import { collectPackageContractFacts } from "#src/infrastructure/repository/package-contract-facts.js";
import { createImportFactsCache } from "#src/infrastructure/repository/import-facts-cache.js";

const typeDeclaration = /\.d\.[cm]?ts$/;
const literalText = (node) => ts.isStringLiteralLike(node) ? node.text : null;
const typeOnlyBindings = (clause) => clause?.isTypeOnly || !clause?.name && clause?.namedBindings && ts.isNamedImports(clause.namedBindings) &&
  clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every((element) => element.isTypeOnly);

function importsInFile(source, filename, scriptKind) {
  const sourceFile = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind);
  const imports = [];
  let requireShadowed = false;
  const requireAliases = new Set();
  const hasRequireBinding = (name) => {
    if (ts.isIdentifier(name)) return name.text === "require";
    return name.elements?.some((element) => element.name && hasRequireBinding(element.name)) ?? false;
  };
  const collectBindings = (node) => {
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name && hasRequireBinding(node.name)) requireShadowed = true;
    if (ts.isImportClause(node) && node.name?.text === "require") requireShadowed = true;
    if ((ts.isImportSpecifier(node) || ts.isNamespaceImport(node) || ts.isImportEqualsDeclaration(node)) && node.name?.text === "require") requireShadowed = true;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isIdentifier(node.initializer) && node.initializer.text === "require") requireAliases.add(node.name.text);
    ts.forEachChild(node, collectBindings);
  };
  collectBindings(sourceFile);
  const add = (node, expression, form, kind = "value", reason, inlineTypes = false) => {
    const location = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const specifier = expression ? literalText(expression) : null;
    imports.push({ specifier, form, kind: typeDeclaration.test(filename) ? "type" : kind,
      line: location.line + 1, column: location.character + 1,
      ...(inlineTypes ? { inlineTypes: true } : {}),
      ...(reason || specifier === null ? { unknown: reason ?? "Computed module specifier is outside static recognition." } : {}) });
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) add(node, node.moduleSpecifier, "import", typeOnlyBindings(node.importClause) ? "type" : "value", undefined,
      Boolean(typeOnlyBindings(node.importClause) && !node.importClause.isTypeOnly));
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const onlyTypes = node.isTypeOnly || node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every((element) => element.isTypeOnly);
      add(node, node.moduleSpecifier, "re-export", onlyTypes ? "type" : "value", undefined, Boolean(onlyTypes && !node.isTypeOnly));
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) add(node, node.argument.literal, "import", "type");
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node, node.moduleReference.expression, "require", node.isTypeOnly ? "type" : "value");
    else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) add(node, node.arguments[0], "dynamic-import");
      else if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
        add(node, node.arguments[0], "require", "value", requireShadowed ? "The require identifier is locally bound; no global CJS resolution is inferred." : undefined);
      } else if (ts.isIdentifier(node.expression) && requireAliases.has(node.expression.text)) add(node, node.arguments[0], "require", "value", "Aliased require calls are outside static recognition.");
      else if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "require") add(node, node.arguments[0], "require", "value", "Member loader calls such as module.require are outside static recognition.");
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { imports, errors: sourceFile.parseDiagnostics.map((diagnostic) => ({
    stage: "workspace-imports", code: "parse-error", field: filename,
    message: ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
  })) };
}

const importFactsRecognizerDigest = createHash("sha256").update([
  importsInFile.toString(), typeDeclaration.toString(), literalText.toString(), typeOnlyBindings.toString(),
].join("\0")).digest("hex");

/** Adapter facts retain unknown candidates instead of inventing resolved edges. */
export function observeWorkspaceImports({ root, config, inventory, projects, projectErrors = [], resolverContext, cacheDirectory }) {
  const resolver = createWorkspaceResolver({ root, config, inventory, projects, resolverContext });
  const cache = cacheDirectory ? createImportFactsCache({ root, cacheDirectory,
    recognizerDigest: importFactsRecognizerDigest, typescriptVersion: ts.version }) : null;
  const edges = [];
  const errors = [];
  for (const file of inventory.files) {
    let parsed;
    try {
      const source = fs.readFileSync(path.resolve(root, file.path), "utf8");
      const scriptKind = ts.getScriptKindFromFileName(file.path);
      const cached = cache?.get({ relativePath: file.path, scriptKind, source });
      if (cached?.facts) parsed = { imports: cached.facts, errors: [] };
      else {
        parsed = importsInFile(source, file.path, scriptKind);
        if (cache && parsed.errors.length === 0 && !parsed.imports.some((fact) => fact.unknown)) cache.set(cached.key, parsed.imports);
      }
    }
    catch (error) { errors.push({ stage: "workspace-imports", code: "read-error", field: file.path, message: error.message }); continue; }
    errors.push(...parsed.errors);
    if (parsed.errors.length) continue;
    const sourceProjects = (projects ?? []).filter((project) => project.fileNames.includes(path.resolve(root, file.path)));
    const unavailable = sourceProjects.length ? [] : projectErrors.filter((error) => error.workspaceId
      ? error.workspaceId === file.workspaceId
      : error.project && (file.path === path.posix.dirname(error.project) || file.path.startsWith(`${path.posix.dirname(error.project)}/`)));
    for (const host of file.hosts ?? [file.host]) for (const fact of parsed.imports) {
      const modes = new Set(sourceProjects.map((project) => project.options.verbatimModuleSyntax === true));
      const runtime = fact.kind === "value" ? "value" : !fact.inlineTypes || typeDeclaration.test(file.path) ? "erased"
        : modes.size !== 1 ? "unknown" : modes.has(true) ? "value" : "erased";
      const projectFailure = unavailable.length ? `TypeScript project discovery is incomplete for this owner: ${unavailable.map(({ project }) => project).join(", ")}. Import resolution is unknown, not evidence of a missing dependency.` : null;
      const resolution = fact.unknown || projectFailure ? { status: "unknown", reason: fact.unknown ?? projectFailure, conditions: [] }
        : resolver.resolve({ ...file, ...fact, kind: runtime === "value" ? "value" : fact.kind, host });
      const typeResolution = !projectFailure && fact.kind === "type" && runtime === "value" ? resolver.resolve({ ...file, ...fact, host }) : null;
      if (config && resolution.sourceTarget && !resolution.sourceTarget.startsWith("..")) resolution.toOwner = resolveRepositoryOwner(config.model, resolution.sourceTarget).owner ?? resolution.toOwner;
      edges.push({ ...fact, ...resolution, runtime, ...(typeResolution ? { typeResolution } : {}), ...(runtime === "unknown" ? { runtimeReason: "Inline type modifiers need an unambiguous compiler emit mode; verbatimModuleSyntax can retain an empty runtime import/re-export." } : {}),
        path: file.path, host, fromWorkspaceId: file.workspaceId, fromOwner: file.owner,
        testOnly: file.testOnly, toolingConfig: file.toolingConfig === true });
    }
  }
  const manifestEdges = inventory.nodes.flatMap((node) => ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap((kind) =>
    Object.entries(node.manifest[kind] ?? {}).map(([name, range]) => ({ fromWorkspaceId: node.id,
      toWorkspaceId: inventory.nodes.find((target) => target.manifest.name === name)?.id ?? null,
      name, range, kind, manifest: node.manifestPath }))));
  const packageContractFacts = collectPackageContractFacts({ root, inventory, resolver, edges });
  return { apiVersion: "repoatlas.workspace-graph/v1", adapterVersion: 1,
    nodes: inventory.nodes, edges, manifests: manifestEdges, errors: [...errors, ...packageContractFacts.errors], packageContractFacts,
    ...(config?.model?.externalPackages === undefined ? {} : { externalPackages: structuredClone(config.model.externalPackages) }),
    unknown: [...edges.filter((edge) => edge.status === "unknown" || edge.runtime === "unknown"), ...packageContractFacts.unknown],
    prerequisites: [...edges.filter((edge) => ["missing-artifact", "unresolved"].includes(edge.status)).map((edge) => ({ stage: "workspace-resolver",
      code: edge.status, field: edge.path, line: edge.line, specifier: edge.specifier, message: edge.reason, conditions: edge.conditions })),
      ...packageContractFacts.prerequisites],
    projects: projects.map((project) => ({ path: project.path, workspaceId: project.workspaceId, owner: project.owner, references: project.references })),
    ...(cache ? { cache: { ...cache.stats } } : {}),
  };
}
