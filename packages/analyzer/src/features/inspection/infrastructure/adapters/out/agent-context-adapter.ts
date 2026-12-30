import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type {
  ContextDeclaration,
  ContextImporter,
  ContextResolution,
  ContextSourceCache,
  ContextSourceFile,
  ContextSourceLimitation,
  ContextSourcesPort,
  ContextSourcesRequest,
  ContextSourcesResult,
} from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { collectModuleTypedefs } from "#src/features/repository/typescript.js";

type DeclarationKind = "class" | "function" | "interface" | "type" | "enum" | "namespace" | "variable";
type ModuleEdgeKind = "side-effect-import" | "default-import" | "named-import" | "namespace-import" |
  "named-reexport" | "star-reexport";

interface ContextImportEdge {
  readonly specifier: string;
  readonly importedName: string | null;
  readonly localName?: string;
  readonly exportedName?: string;
  readonly kind: ModuleEdgeKind;
  readonly typeOnly?: boolean;
  readonly usedMembers?: readonly string[];
}

interface LocalExportEdge {
  readonly kind: "local-reexport";
  readonly importedName: string;
  readonly exportedName: string;
  readonly typeOnly?: boolean;
}

type ContextEdge = ContextImportEdge | LocalExportEdge;

interface ResolvedContextEdge extends ContextImportEdge {
  readonly path: string;
  readonly target: string;
  readonly host: string;
  readonly resolutionStatus: string;
}

interface LocalExportRecord extends LocalExportEdge {
  readonly path: string;
}

interface UnresolvedContextEdge {
  readonly path: string;
  readonly status: string;
  readonly reason?: string | null;
  readonly specifier?: string;
  readonly host?: string;
}

interface ContextIndex {
  readonly schema: string;
  readonly declarations: ContextDeclaration[];
  readonly imports: ResolvedContextEdge[];
  readonly reexports: ResolvedContextEdge[];
  readonly localExports: LocalExportRecord[];
  readonly unresolved: UnresolvedContextEdge[];
  readonly sourceFileCount: number;
}

interface FileFacts {
  readonly schema: string;
  readonly declarations: ContextDeclaration[];
  readonly edges: ContextEdge[];
}

interface ParsedFactsRequest {
  readonly root: string;
  readonly file: ContextSourceFile;
  readonly source: string;
  readonly cache?: ContextSourceCache | null;
}

interface BuildContextIndexRequest {
  readonly root: string;
  readonly files: readonly ContextSourceFile[];
  readonly resolve: ContextSourcesRequest["resolve"];
  readonly cache?: ContextSourceCache | null;
}

interface ProjectContextIndexRequest {
  readonly root: string;
  readonly target?: string | null;
  readonly symbol?: string | null;
  readonly tests: NonNullable<ContextSourcesRequest["tests"]>;
  readonly index: ContextIndex;
}

const declarationKinds: readonly { readonly predicate: (node: ts.Node) => boolean; readonly kind: Exclude<DeclarationKind, "variable"> }[] = [
  { predicate: (node) => ts.isClassDeclaration(node), kind: "class" },
  { predicate: (node) => ts.isFunctionDeclaration(node), kind: "function" },
  { predicate: (node) => ts.isInterfaceDeclaration(node), kind: "interface" },
  { predicate: (node) => ts.isTypeAliasDeclaration(node), kind: "type" },
  { predicate: (node) => ts.isEnumDeclaration(node), kind: "enum" },
  { predicate: (node) => ts.isModuleDeclaration(node), kind: "namespace" },
];

const relativePath = (root: string, filename: string): string => path.relative(root, filename).split(path.sep).join("/");
const absolutePath = (root: string, filename: string): string => path.resolve(root, filename);

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
  return modifiers?.some((modifier) => modifier.kind === kind) ?? false;
}

function sourceFile(filename: string, source: string): ts.SourceFile {
  const extension = path.extname(filename).toLowerCase();
  const scriptKind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX :
    [".js", ".mjs", ".cjs"].includes(extension) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  return ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind);
}

// An overload set must be contiguous in one statement list. A name alone
// cannot distinguish separate blocks or ambient declarations.
function indexOverloads(statements: readonly ts.Statement[], signatures: Set<ts.Node>,
  implementations: Map<ts.Node, ts.FunctionDeclaration[]>): void {
  let pending: ts.FunctionDeclaration[] = [];
  for (const statement of statements) {
    if (!ts.isFunctionDeclaration(statement) || !statement.name || hasModifier(statement, ts.SyntaxKind.DeclareKeyword)) {
      pending.length = 0;
      continue;
    }
    const first = pending[0];
    if (first && (first.name?.text !== statement.name.text ||
        hasModifier(first, ts.SyntaxKind.ExportKeyword) !== hasModifier(statement, ts.SyntaxKind.ExportKeyword) ||
        hasModifier(first, ts.SyntaxKind.DefaultKeyword) !== hasModifier(statement, ts.SyntaxKind.DefaultKeyword))) {
      pending.length = 0;
    }
    if (!statement.body) pending.push(statement);
    else if (pending.length) {
      implementations.set(statement, pending);
      for (const signature of pending) signatures.add(signature);
      pending = [];
    }
  }
}

function declarationsIn(root: string, filename: string, ast: ts.SourceFile): ContextDeclaration[] {
  const declarations: ContextDeclaration[] = [];
  const signatures = new Set<ts.Node>();
  const implementations = new Map<ts.Node, ts.FunctionDeclaration[]>();
  const canOverload = !ast.isDeclarationFile && /\.[cm]?tsx?$/i.test(filename);
  const visit = (node: ts.Node, containers: string[] = [], exportedByNamespace = false): void => {
    if (canOverload && (ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isBlock(node) || ts.isCaseOrDefaultClause(node))) {
      indexOverloads(node.statements, signatures, implementations);
    }
    if (signatures.has(node)) return;
    const variableDeclaration = ts.isVariableDeclaration(node) && ts.isIdentifier(node.name);
    const kind: DeclarationKind | null = variableDeclaration ? "variable" :
      declarationKinds.find(({ predicate }) => predicate(node))?.kind ?? null;
    const nameNode = ts.isDeclarationStatement(node) || ts.isVariableDeclaration(node) ? node.name : undefined;
    const name = nameNode && (ts.isIdentifier(nameNode) || ts.isStringLiteralLike(nameNode)) ? nameNode.text : null;
    const defaultExport = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
    const nodeExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || defaultExport;
    const variableExported = variableDeclaration && ts.isVariableStatement(node.parent.parent)
      && hasModifier(node.parent.parent, ts.SyntaxKind.ExportKeyword);
    const effectiveName = kind && !name && defaultExport ? "default" : name;
    const explicitExport = nodeExported || variableExported;
    if (kind && effectiveName) {
      const location = ast.getLineAndCharacterOfPosition(nameNode?.getStart(ast) ?? node.getStart(ast));
      const overloads = implementations.get(node)?.map((signature) => {
        const start = ast.getLineAndCharacterOfPosition((signature.name ?? signature).getStart(ast));
        return { line: start.line + 1, column: start.character + 1, signature: signature.getText(ast) };
      });
      declarations.push({
        name: effectiveName,
        qualifiedName: [...containers, effectiveName].join("."),
        containers,
        path: relativePath(root, filename),
        line: location.line + 1,
        column: location.character + 1,
        kind,
        exported: containers.length ? exportedByNamespace && explicitExport : explicitExport,
        defaultExport,
        ...(overloads ? { overloads } : {}),
      });
    }
    const nestedContainers = kind === "namespace" && name ? [...containers, name] : containers;
    const nestedExport = kind === "namespace" && name
      ? containers.length ? exportedByNamespace && explicitExport : explicitExport
      : exportedByNamespace;
    ts.forEachChild(node, (child) => visit(child, nestedContainers, nestedExport));
  };
  visit(ast);
  if (/\.(?:[cm]?js|jsx)$/i.test(filename) && ts.isExternalModule(ast)) {
    for (const [name, type] of collectModuleTypedefs(ast)) {
      if (declarations.some((entry) => entry.qualifiedName === name)) continue;
      const location = ast.getLineAndCharacterOfPosition(type.getStart(ast));
      declarations.push({ name, qualifiedName: name, containers: [], path: relativePath(root, filename),
        line: location.line + 1, column: location.character + 1, kind: "type", exported: true, defaultExport: false });
    }
  }
  return declarations;
}

function namespaceMembers(ast: ts.SourceFile, localName: string): string[] {
  const members = new Set<string>();
  const expressionPath = (node: ts.Node): string[] => {
    if (ts.isIdentifier(node)) return [node.text];
    if (ts.isQualifiedName(node)) return [...expressionPath(node.left), node.right.text];
    if (ts.isPropertyAccessExpression(node)) return [...expressionPath(node.expression), node.name.text];
    if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)) {
      return [...expressionPath(node.expression), node.argumentExpression.text];
    }
    return [];
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isQualifiedName(node)) {
      const parts = expressionPath(node);
      if (parts[0] === localName && parts.length > 1) members.add(parts.slice(1).join("."));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return [...members];
}

function bindingsForImport(ast: ts.SourceFile): ContextEdge[] {
  const edges: ContextEdge[] = [];
  for (const statement of ast.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const clause = statement.importClause;
      if (!clause) {
        edges.push({ specifier: statement.moduleSpecifier.text, importedName: null, kind: "side-effect-import" });
        continue;
      }
      if (clause.name) edges.push({
        specifier: statement.moduleSpecifier.text,
        importedName: "default",
        localName: clause.name.text,
        kind: "default-import",
        typeOnly: clause.isTypeOnly,
      });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const element of clause.namedBindings.elements) edges.push({
          specifier: statement.moduleSpecifier.text,
          importedName: element.propertyName?.text ?? element.name.text,
          localName: element.name.text,
          kind: "named-import",
          typeOnly: clause.isTypeOnly || element.isTypeOnly,
        });
      } else if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
        edges.push({
          specifier: statement.moduleSpecifier.text,
          importedName: "*",
          localName: clause.namedBindings.name.text,
          kind: "namespace-import",
          typeOnly: clause.isTypeOnly,
          usedMembers: namespaceMembers(ast, clause.namedBindings.name.text),
        });
      }
    } else if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const clause = statement.exportClause;
      if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) edges.push({
          specifier: statement.moduleSpecifier.text,
          importedName: element.propertyName?.text ?? element.name.text,
          exportedName: element.name.text,
          kind: "named-reexport",
          typeOnly: statement.isTypeOnly || element.isTypeOnly,
        });
      } else if (!clause) edges.push({
        specifier: statement.moduleSpecifier.text,
        importedName: "*",
        exportedName: "*",
        kind: "star-reexport",
        typeOnly: statement.isTypeOnly,
      });
    } else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause &&
      ts.isNamedExports(statement.exportClause)) {
      for (const element of statement.exportClause.elements) edges.push({
        importedName: element.propertyName?.text ?? element.name.text,
        exportedName: element.name.text,
        kind: "local-reexport",
        typeOnly: statement.isTypeOnly || element.isTypeOnly,
      });
    } else if (ts.isExportAssignment(statement) && !statement.isExportEquals && ts.isIdentifier(statement.expression)) {
      edges.push({ importedName: statement.expression.text, exportedName: "default", kind: "local-reexport" });
    }
  }
  return edges;
}

function targetPath(root: string, resolution: ContextResolution | null | undefined): string | null {
  const candidate = resolution?.sourceTarget ?? resolution?.target;
  if (typeof candidate !== "string") return null;
  const absolute = path.isAbsolute(candidate) ? candidate : path.resolve(root, candidate);
  const relative = path.relative(root, absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relativePath(root, absolute);
}

function relatedModuleNames(selectedPath: string, selectedName: string,
  reexports: readonly ResolvedContextEdge[]): Map<string, Set<string>> {
  const names = new Set([selectedName]);
  const results = new Map([[selectedPath, names]]);
  const pending: [string, string][] = [...names].map((name) => [selectedPath, name]);
  while (pending.length) {
    const next = pending.shift();
    if (!next) continue;
    const [target, name] = next;
    for (const edge of reexports) {
      if (edge.target !== target || edge.kind === "star-reexport" && name === "default") continue;
      const exportedName = edge.kind === "star-reexport" ? name : edge.exportedName;
      if (edge.importedName !== "*" && edge.importedName !== name) continue;
      if (typeof exportedName !== "string") continue;
      const existing = results.get(edge.path) ?? new Set<string>();
      results.set(edge.path, existing);
      if (existing.has(exportedName)) continue;
      existing.add(exportedName);
      pending.push([edge.path, exportedName]);
    }
  }
  return results;
}

function declarationExports(declaration: ContextDeclaration, localExports: readonly LocalExportRecord[]): string[] {
  const names = new Set<string>();
  if (declaration.exported) names.add(declaration.defaultExport ? "default" : declaration.name);
  for (const edge of localExports) {
    if (edge.path === declaration.path && edge.importedName === declaration.name) names.add(edge.exportedName);
  }
  return [...names];
}

function namespaceUse(edge: ResolvedContextEdge,
  declaration: ContextDeclaration, exportedNames: ReadonlySet<string>): boolean {
  return (edge.usedMembers ?? []).some((member) => declaration.containers.length
    ? member === declaration.qualifiedName
    : exportedNames.has(member));
}

const CONTEXT_INDEX_SCHEMA = "agent-context-source-index/v3";
const CONTEXT_FILE_SCHEMA = "agent-context-file-facts/v3";
const digest = (value: string): string => createHash("sha256").update(value).digest("hex");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validFileFacts(value: unknown): value is FileFacts {
  return isRecord(value) && value.schema === CONTEXT_FILE_SCHEMA && Array.isArray(value.declarations) && Array.isArray(value.edges);
}

function validContextIndex(value: unknown): value is ContextIndex {
  return isRecord(value) && value.schema === CONTEXT_INDEX_SCHEMA && Array.isArray(value.declarations) && Array.isArray(value.imports) &&
    Array.isArray(value.reexports) && Array.isArray(value.localExports) && Array.isArray(value.unresolved) &&
    Number.isInteger(value.sourceFileCount);
}

function contextIndexKey(cache: ContextSourceCache, projects: unknown): string {
  return digest(`${CONTEXT_INDEX_SCHEMA}\0${cache.snapshot}\0${JSON.stringify(projects)}`);
}

function parsedFactsFor({ root, file, source, cache }: ParsedFactsRequest): FileFacts {
  const fileKey = `${file.path}\0${digest(source)}`;
  const cached = cache?.get?.("context-file", fileKey);
  if (validFileFacts(cached)) return cached;

  const absolute = absolutePath(root, file.path);
  const ast = sourceFile(file.path, source);
  const facts: FileFacts = {
    schema: CONTEXT_FILE_SCHEMA,
    declarations: declarationsIn(root, absolute, ast),
    edges: bindingsForImport(ast),
  };
  cache?.put?.("context-file", fileKey, facts);
  return facts;
}

function buildContextIndex({ root, files, resolve, cache }: BuildContextIndexRequest): { readonly index: ContextIndex; readonly complete: boolean } {
  const declarations: ContextDeclaration[] = [];
  const imports: ResolvedContextEdge[] = [];
  const reexports: ResolvedContextEdge[] = [];
  const localExports: LocalExportRecord[] = [];
  const unresolved: UnresolvedContextEdge[] = [];
  let unreadable = false;

  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(file.path)) continue;
    const absolute = absolutePath(root, file.path);
    let source;
    try {
      source = fs.readFileSync(absolute, "utf8");
    } catch (error) {
      unreadable = true;
      unresolved.push({ path: file.path, status: "unreadable", reason: error instanceof Error ? error.message : String(error) });
      continue;
    }

    const facts = parsedFactsFor({ root, file, source, cache });
    declarations.push(...facts.declarations);
    for (const edge of facts.edges) {
      if (edge.kind === "local-reexport") {
        localExports.push({ path: file.path, ...edge });
        continue;
      }
      const hosts = file.hosts?.length ? file.hosts : [file.host ?? "node"];
      const resolvedTargets = new Set();
      for (const host of hosts) {
        const resolution = resolve({ path: file.path, specifier: edge.specifier, kind: edge.typeOnly ? "type" : "value",
          form: "import", host, testOnly: file.testOnly === true });
        const resolvedPath = targetPath(root, resolution);
        const hasSourceEvidence = typeof resolution?.sourceTarget === "string";
        if (!resolvedPath || resolution.status !== "resolved" && !(hasSourceEvidence && resolution.status === "missing-artifact")) {
          if (resolution?.status === "unknown" || resolution?.status === "unresolved") {
            unresolved.push({ path: file.path, specifier: edge.specifier, host, status: resolution.status, reason: resolution.reason ?? null });
          }
          continue;
        }
        const key = `${host}\0${resolvedPath}`;
        if (resolvedTargets.has(key)) continue;
        resolvedTargets.add(key);
        const record = { path: file.path, target: resolvedPath, host, resolutionStatus: resolution.status, ...edge };
        if (edge.kind.endsWith("reexport")) reexports.push(record);
        else imports.push(record);
      }
    }
  }

  return {
    index: { schema: CONTEXT_INDEX_SCHEMA, declarations, imports, reexports, localExports, unresolved, sourceFileCount: files.length },
    complete: !unreadable,
  };
}

// Keep the full index in inventory order. A module edit replaces all rows
// from that module, including removed declarations and unresolved imports.
function updateContextIndex(request: BuildContextIndexRequest, projects: unknown) {
  const { files, cache } = request;
  if (!cache?.layout || !cache.common || !cache.modules) return buildContextIndex(request);
  const modules = cache.modules;
  const key = digest(JSON.stringify([CONTEXT_INDEX_SCHEMA, cache.layout, cache.common, projects, files]));
  const prior = cache.get?.("context-parts", key);
  let result;
  if (isRecord(prior) && validContextIndex(prior.index) && prior.modules instanceof Map) {
    const hashes = prior.modules;
    const changed = files.filter(({ path }) => !modules.has(path) || hashes.get(path) !== modules.get(path));
    const updated = buildContextIndex({ ...request, files: changed });
    const replaced = new Set(changed.map(({ path }) => path));
    const order = new Map(files.map(({ path }, position) => [path, position]));
    const merge = <T extends { path: string }>(previous: T[], fresh: T[]) =>
      [...previous.filter((row) => !replaced.has(row.path)), ...fresh]
        .sort((left, right) => order.get(left.path)! - order.get(right.path)!);
    const previous = prior.index;
    const next = updated.index;
    result = { complete: updated.complete, index: { schema: CONTEXT_INDEX_SCHEMA, sourceFileCount: files.length,
      declarations: merge(previous.declarations, next.declarations), imports: merge(previous.imports, next.imports),
      reexports: merge(previous.reexports, next.reexports), localExports: merge(previous.localExports, next.localExports),
      unresolved: merge(previous.unresolved, next.unresolved) } };
  } else result = buildContextIndex(request);
  if (result.complete) cache.put?.("context-parts", key, { modules, index: result.index });
  return result;
}

function projectContextIndex({ root, target, symbol, tests, index }: ProjectContextIndexRequest): ContextSourcesResult {
  const selectedPath = target ? relativePath(root, absolutePath(root, target)) : null;
  const queryDeclarations = index.declarations.filter((entry) => selectedPath === null || entry.path === selectedPath);
  const matches = symbol ? queryDeclarations.filter((entry) => entry.name === symbol || entry.qualifiedName === symbol) : [];
  const selectedDeclaration = matches.length === 1 ? matches[0] : null;
  const effectivePath = selectedDeclaration?.path ?? selectedPath;
  if (!effectivePath) return {
    declarations: matches,
    importers: [],
    tests: [],
    upstreamImporters: [],
    limitations: [{ code: "symbol-not-found", message: "No declaration with this exact name was found in the managed source inventory." }],
    sourceFileCount: index.sourceFileCount,
  };

  const pathQuery = symbol === null;
  const declarationsAtPath = queryDeclarations.filter((entry): boolean => entry.path === effectivePath);
  const relevantPaths = new Map<string, Set<string>>();
  const reexports = [...index.reexports];
  if (pathQuery) {
    relevantPaths.set(effectivePath, new Set(["*"]));
  } else if (selectedDeclaration) {
    // A facade can import a binding and re-export it in a separate statement.
    const importedBindings = new Map<string, ResolvedContextEdge[]>();
    for (const edge of index.imports.filter((entry) => entry.localName && entry.importedName !== "*")) {
      const key = `${edge.path}\0${edge.localName}`;
      const bindings = importedBindings.get(key) ?? [];
      bindings.push(edge);
      importedBindings.set(key, bindings);
    }
    for (const alias of index.localExports) {
      for (const edge of importedBindings.get(`${alias.path}\0${alias.importedName}`) ?? []) {
        reexports.push({ ...edge, kind: "named-reexport", exportedName: alias.exportedName });
      }
    }
    const publicNames = declarationExports(selectedDeclaration, index.localExports);
    for (const publicName of publicNames) {
      for (const [filename, names] of relatedModuleNames(effectivePath, publicName, reexports)) {
          const currentNames = relevantPaths.get(filename) ?? new Set<string>();
          relevantPaths.set(filename, currentNames);
          for (const name of names) currentNames.add(name);
      }
    }
  }

  const importers: ContextImporter[] = [];
  for (const edge of reexports) {
    const exportedNames = relevantPaths.get(edge.path);
    const targetNames = relevantPaths.get(edge.target);
    const matchesSelectedExport = edge.kind === "star-reexport"
      ? targetNames !== undefined && [...targetNames].some((name) => name !== "default" && exportedNames?.has(name) === true)
      : typeof edge.importedName === "string" && typeof edge.exportedName === "string" &&
      targetNames?.has(edge.importedName) === true && exportedNames?.has(edge.exportedName) === true;
    if (pathQuery ? edge.target === effectivePath : matchesSelectedExport) {
      importers.push({
        path: edge.path,
        target: edge.target,
        importedName: edge.importedName,
        exportedName: edge.exportedName,
        kind: edge.kind,
        host: edge.host,
        resolutionStatus: edge.resolutionStatus,
        evidence: "reexport",
      });
    }
  }
  for (const edge of index.imports) {
    const exportedNames = relevantPaths.get(edge.target);
    if (!exportedNames) continue;
    let relevant = pathQuery;
    if (!pathQuery && selectedDeclaration) {
      if (edge.kind === "namespace-import") relevant = namespaceUse(edge, selectedDeclaration, exportedNames);
      else if (edge.kind === "side-effect-import") relevant = false;
      else relevant = edge.importedName !== null && exportedNames.has(edge.importedName);
    }
    if (!relevant) continue;
    importers.push({
      path: edge.path,
      importedName: edge.importedName,
      kind: edge.kind,
      host: edge.host,
      resolutionStatus: edge.resolutionStatus,
      evidence: edge.kind.includes("reexport") ? "reexport" : edge.kind === "namespace-import"
        ? "namespace-member-access" : edge.kind === "side-effect-import" ? "side-effect-import" : "named-import",
    });
  }

  const testPaths = new Set(tests.map((test) => typeof test === "string" ? test : test.path));
  const relatedTests = importers.filter(({ path: importer }) => testPaths.has(importer));
  const productionImporters = importers.filter(({ path: importer }) => !testPaths.has(importer));
  const importerPaths = new Set(productionImporters.map(({ path: importer }) => importer));
  const upstreamImporters: ContextImporter[] = index.imports.filter((edge) => importerPaths.has(edge.target) && !importerPaths.has(edge.path) && !testPaths.has(edge.path))
    .map((edge) => ({ path: edge.path, relatedTo: edge.target, importedName: edge.importedName,
      host: edge.host, evidence: "imports-related-module" }));

  const limitations: ContextSourceLimitation[] = [
    { code: "static-import-evidence", message: "Import and re-export relationships are static source facts. They do not prove that a function is called or that a behavior test exercises this declaration." },
    { code: "source-resolution-scope", message: "Only static ESM imports and re-exports in inventoried source files are followed. Computed imports, CommonJS loading, generated files outside the inventory, and indirect behavioral test coverage are not established." },
  ];
  if (symbol && selectedDeclaration && !selectedDeclaration.exported && !index.localExports.some((edge) =>
    edge.path === selectedDeclaration.path && edge.importedName === selectedDeclaration.name)) {
    limitations.push({ code: "private-declaration", path: selectedDeclaration.path,
      message: "The declaration is private to its module, so cross-module symbol consumers cannot be established from imports." });
  }
  if (index.unresolved.length) limitations.push({ code: "unresolved-import-targets", count: index.unresolved.length,
    examples: index.unresolved.slice(0, 10), message: "Some literal imports did not resolve through the workspace resolver and could conceal additional relationships." });

  return {
    declarations: selectedDeclaration ? [selectedDeclaration] : declarationsAtPath,
    importers: productionImporters,
    tests: relatedTests,
    upstreamImporters,
    limitations,
    sourceFileCount: index.sourceFileCount,
  };
}

/**
 * Observe named declarations and static import relationships over the managed file inventory.
 * The graph reports import and re-export evidence. It does not establish execution or calls.
 * @type {import("#src/features/inspection/application/ports/out/types/inspection-port.js").ContextSourcesPort}
 */
export const observeAgentContextSources: ContextSourcesPort = ({
  root,
  target = null,
  symbol = null,
  files,
  resolve,
  tests = [],
  cache = null,
  projects = null,
}: ContextSourcesRequest): ContextSourcesResult => {
  const repositoryRoot = path.resolve(root);
  if (!Array.isArray(files) || typeof resolve !== "function") {
    throw new TypeError("Agent context source observation requires the managed file inventory and workspace resolver.");
  }

  const key = typeof cache?.snapshot === "string" ? contextIndexKey(cache, projects) : null;
  let index: unknown = key ? cache?.get?.("context-index", key) : undefined;
  if (!validContextIndex(index)) {
    const built = updateContextIndex({ root: repositoryRoot, files, resolve, cache }, projects);
    index = built.index;
    if (built.complete && key) cache?.put?.("context-index", key, index);
  }
  if (!validContextIndex(index)) throw new TypeError("Cached agent context index is invalid.");
  return projectContextIndex({ root: repositoryRoot, target, symbol, tests, index });
};
