import ts from "typescript";

function hasBinding(name: ts.BindingName): boolean {
  return ts.isIdentifier(name) || name.elements.some(element => ts.isBindingElement(element) && hasBinding(element.name));
}

/** Observe explicit exported names, including type-only and renamed bindings. */
export function hasNamedFeatureExport(filename: string, source: string): boolean {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS);
  return file.statements.some(statement => {
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      return Boolean(clause && ts.isNamedExports(clause) && clause.elements.some(item => item.name.text !== "default"));
    }
    if (!ts.canHaveModifiers(statement)) return false;
    const modifiers = ts.getModifiers(statement) ?? [];
    if (!modifiers.some(item => item.kind === ts.SyntaxKind.ExportKeyword) || modifiers.some(item => item.kind === ts.SyntaxKind.DefaultKeyword)) return false;
    if (ts.isVariableStatement(statement)) return statement.declarationList.declarations.some(item => hasBinding(item.name));
    return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isModuleDeclaration(statement)) &&
      !!statement.name && ts.isIdentifier(statement.name);
  });
}
