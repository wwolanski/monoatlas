import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import ts from "typescript";

import { resolveModuleSpecifier } from "#src/features/repository/typescript.js";

const MAX_HELPER_CACHE_ENTRIES = 512;

/** Create short lived caches for a single Vitest quality pass. */
export function createVitestAssertionHelperCache() {
  return new Map();
}

function cacheValue(cache, key, create) {
  if (!cache) return create();
  if (cache.has(key)) {
    const value = cache.get(key);
    cache.delete(key);
    cache.set(key, value);
    return value;
  }
  const value = create();
  cache.set(key, value);
  if (cache.size > MAX_HELPER_CACHE_ENTRIES) cache.delete(cache.keys().next().value);
  return value;
}

function parse(source, filename) {
  return ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true,
    /\.tsx$/i.test(filename) ? ts.ScriptKind.TSX : /\.jsx$/i.test(filename) ? ts.ScriptKind.JSX : ts.ScriptKind.TS);
}

function importBindings(sourceFile) {
  const bindings = new Map();
  const namespaces = new Set();
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        statement.moduleSpecifier.text !== "vitest") continue;
    const clause = statement.importClause;
    if (!clause) continue;
    if (clause.name) bindings.set(clause.name.text, "default");
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) namespaces.add(named.name.text);
    if (named && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        const imported = (element.propertyName ?? element.name).text;
        if (["expect", "assert"].includes(imported)) bindings.set(element.name.text, imported);
      }
    }
  }
  return { bindings, namespaces };
}

function bindingShadowed(body, names) {
  let shadowed = false;
  const inspectBindingName = (name) => {
    if (ts.isIdentifier(name) && names.has(name.text)) shadowed = true;
  };
  const visit = (node, root = false) => {
    if (shadowed) return;
    if (!root && (ts.isFunctionLike(node) || ts.isClassLike(node))) {
      for (const parameter of node.parameters ?? []) inspectBindingName(parameter.name);
      if (node.name) inspectBindingName(node.name);
      if (node.body) ts.forEachChild(node.body, (child) => visit(child));
      return;
    }
    if (ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
      if (node.name) inspectBindingName(node.name);
    }
    ts.forEachChild(node, (child) => visit(child));
  };
  visit(body, true);
  return shadowed;
}

function hasAssertionMatcher(fn, sourceFile) {
  const body = fn.body;
  if (!body) return false;
  const { bindings, namespaces } = importBindings(sourceFile);
  const validExpectNames = new Set([...bindings].filter(([, imported]) => imported === "expect").map(([local]) => local));
  const validAssertNames = new Set([...bindings].filter(([, imported]) => imported === "assert").map(([local]) => local));
  const validNamespaces = new Set(namespaces);
  const shadows = new Set([...validExpectNames, ...validAssertNames, ...validNamespaces]);
  for (const parameter of fn.parameters ?? []) {
    if (ts.isIdentifier(parameter.name) && shadows.has(parameter.name.text)) return false;
  }
  if (bindingShadowed(body, shadows)) return false;
  let found = false;
  const visit = (node, root = false) => {
    if (found) return;
    if (!root && ts.isFunctionLike(node)) return;
    if (ts.isCallExpression(node)) {
      const expression = node.expression;
      if (ts.isPropertyAccessExpression(expression)) {
        const receiver = expression.expression;
        const matcher = expression.name.text;
        if (ts.isCallExpression(receiver) && ts.isIdentifier(receiver.expression) &&
            validExpectNames.has(receiver.expression.text) && /^to[A-Z]/.test(matcher)) found = true;
        if (ts.isCallExpression(receiver) && ts.isPropertyAccessExpression(receiver.expression) &&
            ts.isIdentifier(receiver.expression.expression) && validNamespaces.has(receiver.expression.expression.text) &&
            receiver.expression.name.text === "expect" && /^to[A-Z]/.test(matcher)) found = true;
        if (ts.isIdentifier(receiver) && validAssertNames.has(receiver.text) &&
            /^(?:ok|equal|strictEqual|deepEqual|notEqual|throws|rejects|match|fail|is[A-Z])$/.test(matcher)) found = true;
      }
    }
    ts.forEachChild(node, (child) => visit(child));
  };
  visit(body, true);
  return found;
}

function functionDeclarationName(statement) {
  if (ts.isFunctionDeclaration(statement) && statement.name) return [statement.name.text, statement];
  if (ts.isVariableStatement(statement)) {
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      if (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer)) {
        return [declaration.name.text, declaration.initializer];
      }
    }
  }
  return null;
}

function exportedFunctions(sourceFile) {
  const functions = new Map();
  for (const statement of sourceFile.statements) {
    if (!statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const entry = functionDeclarationName(statement);
    if (entry) functions.set(...entry);
  }
  return functions;
}

function resolvedImportPath(root, importer, specifier) {
  if (specifier.startsWith("#")) {
    const local = resolveModuleSpecifier({ cwd: root, importerPath: importer, specifier });
    if (local) return local.target;
  }
  const require = createRequire(path.resolve(root, importer));
  try {
    const resolved = require.resolve(specifier);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) return resolved;
    return null;
  } catch {
    const base = path.resolve(path.dirname(path.resolve(root, importer)), specifier);
    const candidates = [base, ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"].map((ext) => `${base}${ext}`),
      ...["index.ts", "index.tsx", "index.js", "index.jsx"].map((name) => path.join(base, name))];
    return candidates.find((filename) => fs.existsSync(filename) && fs.statSync(filename).isFile()) ?? null;
  }
}

function importedHelperIsVerified({ root, importer, specifier, exportedName, cache }) {
  const resolved = resolvedImportPath(root, importer, specifier);
  if (!resolved) return false;
  const source = cacheValue(cache, `source\0${resolved}`, () => {
    try { return fs.readFileSync(resolved, "utf8"); }
    catch { return null; }
  });
  if (source === null) return false;
  return cacheValue(cache, `imported\0${resolved}\0${exportedName}\0${source}`, () => {
    const sourceFile = parse(source, resolved);
    const helper = exportedFunctions(sourceFile).get(exportedName);
    return Boolean(helper && hasAssertionMatcher(helper, sourceFile));
  });
}

function hasBindingNamed(sourceFile, name, declaration = null) {
  let found = false;
  const visit = (node) => {
    if (found || ts.isImportDeclaration(node)) return;
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
        ts.isIdentifier(node.name) && node.name.text === name && node !== declaration && node.initializer !== declaration) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/** Find narrowly verified helper names suitable for Vitest's expect-expect rule. */
export function findVerifiedVitestAssertionHelpers({ root, file, source, cache = null }) {
  const cacheKey = `file\0${path.resolve(root, file)}\0${source}`;
  return cacheValue(cache, cacheKey, () => {
  const sourceFile = parse(source, file);
  const names = new Set();
  for (const statement of sourceFile.statements) {
    const entry = functionDeclarationName(statement);
    if (entry && !hasBindingNamed(sourceFile, entry[0], entry[1]) && hasAssertionMatcher(entry[1], sourceFile)) names.add(entry[0]);
  }
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) || !statement.importClause) continue;
    const named = statement.importClause.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) {
      const exportedName = (element.propertyName ?? element.name).text;
      const localName = element.name.text;
      if (!hasBindingNamed(sourceFile, localName) &&
          importedHelperIsVerified({ root, importer: file, specifier: statement.moduleSpecifier.text, exportedName, cache })) names.add(localName);
    }
  }
  return [...names].sort();
  });
}
