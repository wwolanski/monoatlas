import ts from "typescript";

function moduleName(node: ts.Node) {
  return ts.isStringLiteral(node) ? node.text : null;
}

export function bindNamedImports(sourceFile: ts.SourceFile, modules: Set<string>): {
  bindings: Map<string, string>;
  namespaces: Set<string>;
  moduleBindings: Set<string>;
  imports: (string | null)[];
} {
  const bindings = new Map<string, string>();
  const namespaces = new Set<string>();
  const moduleBindings = new Set<string>();
  const imports: (string | null)[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) {
      const from = moduleName(node.moduleSpecifier);
      if (from && modules.has(from)) {
        if (node.importClause?.name) {
          moduleBindings.add(node.importClause.name.text);
          if (from === "node:test") bindings.set(node.importClause.name.text, "test");
        }
        const named = node.importClause?.namedBindings;
        if (named && ts.isNamespaceImport(named)) namespaces.add(named.name.text);
        if (named && ts.isNamedImports(named)) for (const item of named.elements) {
          const imported = item.propertyName?.text ?? item.name.text;
          bindings.set(item.name.text, from === "node:test" && imported === "default" ? "test" : imported);
        }
      }
      imports.push(from);
    } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
        ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === "require" && node.initializer.arguments[0]) {
      const from = moduleName(node.initializer.arguments[0]);
      if (from && modules.has(from)) {
        moduleBindings.add(node.name.text);
        if (from === "node:test") bindings.set(node.name.text, "test");
      }
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer &&
        ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression) &&
        node.initializer.expression.text === "require" && node.initializer.arguments[0]) {
      const from = moduleName(node.initializer.arguments[0]);
      if (from && modules.has(from)) for (const item of node.name.elements) {
        if (ts.isIdentifier(item.name)) bindings.set(item.name.text, item.propertyName?.getText(sourceFile) ?? item.name.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { bindings, namespaces, moduleBindings, imports };
}
