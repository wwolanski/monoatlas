import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import { collectModuleTypedefs } from "#src/features/repository/infrastructure/adapters/out/port-adapter/modules.js";

const declarationKinds = [
  [ts.isClassDeclaration, "class"],
  [ts.isFunctionDeclaration, "function"],
  [ts.isInterfaceDeclaration, "interface"],
  [ts.isTypeAliasDeclaration, "type"],
  [ts.isEnumDeclaration, "enum"],
  [ts.isModuleDeclaration, "namespace"],
];
const relativePath = (root, filename) => path.relative(root, filename).split(path.sep).join("/");
const absolutePath = (root, filename) => path.resolve(root, filename);
const hasModifier = (node, kind) => node.modifiers?.some((modifier) => modifier.kind === kind) ?? false;

function sourceFile(filename, source) {
  return ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.getScriptKindFromFileName(filename));
}

function declarationsIn(root, filename, ast) {
  const declarations = [];
  const visit = (node, containers = [], exportedByNamespace = false) => {
    const variableDeclaration = ts.isVariableDeclaration(node) && ts.isIdentifier(node.name);
    const kind = variableDeclaration ? "variable" : declarationKinds.find(([predicate]) => predicate(node))?.[1] ?? null;
    const name = node.name && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) ? node.name.text : null;
    const defaultExport = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
    const nodeExported = hasModifier(node, ts.SyntaxKind.ExportKeyword) || defaultExport;
    const variableExported = variableDeclaration && ts.isVariableStatement(node.parent.parent)
      && hasModifier(node.parent.parent, ts.SyntaxKind.ExportKeyword);
    const effectiveName = kind && !name && defaultExport ? "default" : name;
    const explicitExport = nodeExported || variableExported;
    if (kind && effectiveName) {
      const location = ast.getLineAndCharacterOfPosition(node.name?.getStart(ast) ?? node.getStart(ast));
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

function namespaceMembers(ast, localName) {
  const members = new Set();
  const expressionPath = (node) => {
    if (ts.isIdentifier(node)) return [node.text];
    if (ts.isQualifiedName(node)) return [...expressionPath(node.left), node.right.text];
    if (ts.isPropertyAccessExpression(node)) return [...expressionPath(node.expression), node.name.text];
    if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)) {
      return [...expressionPath(node.expression), node.argumentExpression.text];
    }
    return [];
  };
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isQualifiedName(node)) {
      const parts = expressionPath(node);
      if (parts[0] === localName && parts.length > 1) members.add(parts.slice(1).join("."));
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return [...members];
}

function bindingsForImport(ast) {
  const edges = [];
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

function targetPath(root, resolution) {
  const candidate = resolution?.sourceTarget ?? resolution?.target;
  if (typeof candidate !== "string") return null;
  const absolute = path.isAbsolute(candidate) ? candidate : path.resolve(root, candidate);
  const relative = path.relative(root, absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return relativePath(root, absolute);
}

function relatedModuleNames(selectedPath, selectedName, reexports) {
  const names = new Set([selectedName]);
  const results = new Map([[selectedPath, names]]);
  const pending = [...names].map((name) => [selectedPath, name]);
  while (pending.length) {
    const [target, name] = pending.shift();
    for (const edge of reexports) {
      if (edge.target !== target || edge.kind === "star-reexport" && name === "default") continue;
      const exportedName = edge.kind === "star-reexport" ? name : edge.exportedName;
      if (edge.importedName !== "*" && edge.importedName !== name) continue;
      if (typeof exportedName !== "string") continue;
      if (!results.has(edge.path)) results.set(edge.path, new Set());
      const existing = results.get(edge.path);
      if (existing.has(exportedName)) continue;
      existing.add(exportedName);
      pending.push([edge.path, exportedName]);
    }
  }
  return results;
}

function declarationExports(declaration, localExports) {
  const names = new Set();
  if (declaration.exported) names.add(declaration.defaultExport ? "default" : declaration.name);
  for (const edge of localExports) {
    if (edge.path === declaration.path && edge.importedName === declaration.name) names.add(edge.exportedName);
  }
  return [...names];
}

function namespaceUse(edge, declaration, exportedNames) {
  return edge.usedMembers.some((member) => declaration.containers.length
    ? member === declaration.qualifiedName
    : exportedNames.has(member));
}

const CONTEXT_INDEX_SCHEMA = "agent-context-source-index/v2";
const CONTEXT_FILE_SCHEMA = "agent-context-file-facts/v2";
const digest = (value) => createHash("sha256").update(value).digest("hex");

function validFileFacts(value) {
  return value?.schema === CONTEXT_FILE_SCHEMA && Array.isArray(value.declarations) && Array.isArray(value.edges);
}

function validContextIndex(value) {
  return value?.schema === CONTEXT_INDEX_SCHEMA && Array.isArray(value.declarations) && Array.isArray(value.imports) &&
    Array.isArray(value.reexports) && Array.isArray(value.localExports) && Array.isArray(value.unresolved) &&
    Number.isInteger(value.sourceFileCount);
}

function contextIndexKey(cache, projects) {
  return digest(`${CONTEXT_INDEX_SCHEMA}\0${cache.snapshot}\0${JSON.stringify(projects)}`);
}

function parsedFactsFor({ root, file, source, cache }) {
  const fileKey = `${file.path}\0${digest(source)}`;
  let facts = cache?.get?.("context-file", fileKey);
  if (validFileFacts(facts)) return facts;

  const absolute = absolutePath(root, file.path);
  const ast = sourceFile(file.path, source);
  facts = {
    schema: CONTEXT_FILE_SCHEMA,
    declarations: declarationsIn(root, absolute, ast),
    edges: bindingsForImport(ast),
  };
  cache?.put?.("context-file", fileKey, facts);
  return facts;
}

function buildContextIndex({ root, files, resolve, cache }) {
  const declarations = [];
  const imports = [];
  const reexports = [];
  const localExports = [];
  const unresolved = [];
  let unreadable = false;

  for (const file of files) {
    if (!/\.(?:[cm]?[jt]sx?)$/i.test(file.path)) continue;
    const absolute = absolutePath(root, file.path);
    let source;
    try {
      source = fs.readFileSync(absolute, "utf8");
    } catch (error) {
      unreadable = true;
      unresolved.push({ path: file.path, status: "unreadable", reason: error.message });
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

function projectContextIndex({ root, target, symbol, tests, index }) {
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
  const declarationsAtPath = queryDeclarations.filter((entry) => entry.path === effectivePath);
  const relevantPaths = new Map();
  const reexports = [...index.reexports];
  if (pathQuery) {
    relevantPaths.set(effectivePath, new Set(["*"]));
  } else if (selectedDeclaration) {
    // A facade can import a binding and re-export it in a separate statement.
    const importedBindings = new Map();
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
        if (!relevantPaths.has(filename)) relevantPaths.set(filename, new Set());
        for (const name of names) relevantPaths.get(filename).add(name);
      }
    }
  }

  const importers = [];
  for (const edge of reexports) {
    const exportedNames = relevantPaths.get(edge.path);
    const targetNames = relevantPaths.get(edge.target);
    if (pathQuery ? edge.target === effectivePath : exportedNames && targetNames &&
        (edge.kind === "star-reexport" || targetNames.has(edge.importedName) && exportedNames.has(edge.exportedName))) {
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
      else relevant = exportedNames.has(edge.importedName);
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
  const upstreamImporters = index.imports.filter((edge) => importerPaths.has(edge.target) && !importerPaths.has(edge.path) && !testPaths.has(edge.path))
    .map((edge) => ({ path: edge.path, relatedTo: edge.target, importedName: edge.importedName,
      host: edge.host, evidence: "imports-related-module" }));

  const limitations = [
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
 * @type {import("#src/features/inspection/application/ports/out/inspection-port.js").ContextSourcesPort}
 */
export function observeAgentContextSources({
  root,
  target = null,
  symbol = null,
  files = [],
  resolve,
  tests = [],
  cache = null,
  projects = null,
} = {}) {
  const repositoryRoot = path.resolve(root);
  if (!Array.isArray(files) || typeof resolve !== "function") {
    throw new TypeError("Agent context source observation requires the managed file inventory and workspace resolver.");
  }

  const key = typeof cache?.snapshot === "string" ? contextIndexKey(cache, projects) : null;
  let index = key ? cache?.get?.("context-index", key) : undefined;
  if (!validContextIndex(index)) {
    const built = buildContextIndex({ root: repositoryRoot, files, resolve, cache });
    index = built.index;
    if (built.complete && key) cache?.put?.("context-index", key, index);
  }
  return projectContextIndex({ root: repositoryRoot, target, symbol, tests, index });
}
