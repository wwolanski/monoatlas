import fs from "node:fs";
import path from "node:path";

import ts from "typescript";

import type { evaluateExtensionEvidence } from "#src/features/architecture/index.js";
import { observeRepositoryPath } from "#src/features/repository/index.js";

function hasBody(body: ts.ConciseBody | undefined) {
  return body !== undefined && (!ts.isBlock(body) || body.statements.length > 0);
}

function implementation(statement: ts.Statement): ts.Node | undefined {
  if (ts.isFunctionDeclaration(statement) && hasBody(statement.body)) return statement.name ?? statement;
  if (ts.isClassDeclaration(statement) && statement.members.length) return statement.name ?? statement;
  if (ts.isExportAssignment(statement) && (ts.isArrowFunction(statement.expression) || ts.isFunctionExpression(statement.expression)) &&
      hasBody(statement.expression.body)) return statement.expression;
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.find(({ initializer }) =>
      initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)) && hasBody(initializer.body))?.name;
  }
}

function reactUse(declaration: ts.Node, source: ts.SourceFile): ts.Node | undefined {
  const bindings = new Set(source.statements.flatMap((statement) => {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier) ||
        !["react", "react-dom", "react-dom/client"].includes(statement.moduleSpecifier.text)) return [];
    const clause = statement.importClause;
    if (!clause || clause.isTypeOnly) return [];
    const names = clause.namedBindings;
    return [...(clause.name ? [clause.name.text] : []),
      ...(names && ts.isNamespaceImport(names) ? [names.name.text] : []),
      ...(names && ts.isNamedImports(names) ? names.elements.filter(({ isTypeOnly }) => !isTypeOnly).map(({ name }) => name.text) : [])];
  }));
  function visit(node: ts.Node): ts.Node | undefined {
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) return node;
    if (ts.isCallExpression(node)) {
      const { expression } = node;
      const root = ts.isPropertyAccessExpression(expression) ? expression.expression : expression;
      if (ts.isIdentifier(root) && bindings.has(root.text)) return node;
    }
    return ts.forEachChild(node, visit);
  }
  return visit(declaration);
}

function site(source: ts.SourceFile, node: ts.Node, symbol: string) {
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return { path: source.fileName, symbol, line: line + 1, column: character + 1 };
}

/** Read production UI source syntax without loading the consumer's runtime. */
export function observePortableUiSources(root: string, boundary: string, files: readonly string[]): Omit<Parameters<typeof evaluateExtensionEvidence>[0], "complete"> {
  const definitions = [];
  const unresolvedDefinitions: string[] = [];
  const directory = observeRepositoryPath(root, path.resolve(root, boundary));
  if (directory.exists && directory.kind !== "directory") {
    unresolvedDefinitions.push(`The declared UI directory ${boundary} is not a regular directory.`);
  }
  for (const file of files) {
    const absolute = path.resolve(root, file);
    try {
      const observed = observeRepositoryPath(root, absolute);
      if (!observed.exists || observed.kind !== "file") throw new Error("The inventory entry is not a regular file.");
      const source = ts.createSourceFile(file, fs.readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
      const parseError = (source as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics?.[0];
      if (parseError) throw new SyntaxError(ts.flattenDiagnosticMessageText(parseError.messageText, " "));
      for (const statement of source.statements) {
        const declaration = implementation(statement);
        if (!declaration) continue;
        const symbol = ts.isIdentifier(declaration) ? declaration.text : "default";
        const use = reactUse(statement, source);
        definitions.push({ site: site(source, declaration, symbol), consumers: use ? [site(source, use, symbol)] : [] });
      }
    } catch (error) {
      unresolvedDefinitions.push(`Unable to inspect ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { definitions, unresolvedDefinitions, unresolvedUses: unresolvedDefinitions };
}

export function missingRealizationDirectories(root: string, directories: readonly string[]): string[] {
  return directories.filter((directory) => !observeRepositoryPath(root, path.resolve(root, directory)).exists);
}
