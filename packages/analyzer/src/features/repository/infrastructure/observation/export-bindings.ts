import ts from "typescript";

import type { ImportFact } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";

type Binding = NonNullable<ImportFact["forwarded"]>[number];

/** Record syntax only. A computed result or a factory call is a new definition. */
export function exportBindings(file: ts.SourceFile): (node: ts.Node) => Binding[] | undefined {
  const local = new Map<string, Binding[]>();
  const explicit = new Set<string>();
  const record = (node: ts.Node, imported: string, exported: string) => {
    const location = file.getLineAndCharacterOfPosition(node.getStart(file));
    const bindings = local.get(imported) ?? [];
    bindings.push({ imported, exported, line: location.line + 1, column: location.character + 1 });
    local.set(imported, bindings);
    explicit.add(exported);
  };
  const names = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) explicit.add(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) names(element.name);
  };
  for (const node of file.statements) {
    if (ts.isExportDeclaration(node)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const item of node.exportClause.elements) {
          explicit.add(item.name.text);
          if (!node.moduleSpecifier) record(node, (item.propertyName ?? item.name).text, item.name.text);
        }
      } else if (node.exportClause) explicit.add(node.exportClause.name.text);
    } else if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) {
      record(node, node.expression.text, "default");
    } else if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(item => item.kind === ts.SyntaxKind.ExportKeyword)) {
      if (ts.isVariableStatement(node)) for (const item of node.declarationList.declarations) names(item.name);
      else if ("name" in node && node.name && ts.isIdentifier(node.name)) explicit.add(node.name.text);
    }
  }
  return node => {
    if (ts.isExportDeclaration(node)) {
      if (!node.exportClause) return [{ imported: "*", exported: "*", except: [...explicit, "default"] }];
      if (ts.isNamespaceExport(node.exportClause)) return [{ imported: "*", exported: node.exportClause.name.text }];
      return node.exportClause.elements.map(item => ({ imported: (item.propertyName ?? item.name).text, exported: item.name.text }));
    }
    if (!ts.isImportDeclaration(node) || !node.importClause || !local.size) return;
    const result: Binding[] = [];
    const add = (name: string, imported: string) => {
      for (const binding of local.get(name) ?? []) result.push({ ...binding, imported });
    };
    const { name, namedBindings } = node.importClause;
    if (name) add(name.text, "default");
    if (namedBindings && ts.isNamespaceImport(namedBindings)) add(namedBindings.name.text, "*");
    else if (namedBindings) for (const item of namedBindings.elements) add(item.name.text, (item.propertyName ?? item.name).text);
    return result.length ? result : undefined;
  };
}
