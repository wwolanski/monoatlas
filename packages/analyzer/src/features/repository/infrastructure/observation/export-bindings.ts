import ts from "typescript";

import type { ModuleExportObservation } from "#src/features/repository/application/ports/in/types/module-export-observation-port.js";
import type { ImportFact } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";

type LocalExportForward = ModuleExportObservation<ts.SourceFile, ts.Node>["localForwards"][number];
type Binding = NonNullable<ImportFact["forwarded"]>[number];
interface Reference { name: string; member?: string }
interface Origin { declaration: ts.ImportDeclaration; imported: string; namespace: boolean; typeOnly: boolean }

function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
    ts.isTypeAssertionExpression(expression) || ts.isNonNullExpression(expression) ||
    ts.isSatisfiesExpression(expression)) expression = expression.expression;
  return expression;
}

function reference(expression: ts.Expression): Reference | undefined {
  const value = unwrap(expression);
  if (ts.isIdentifier(value)) return { name: value.text };
  if (!ts.isPropertyAccessExpression(value) && !ts.isElementAccessExpression(value)) return;
  const base = unwrap(value.expression);
  if (!ts.isIdentifier(base)) return;
  if (ts.isPropertyAccessExpression(value)) return { name: base.text, member: value.name.text };
  if (ts.isStringLiteralLike(value.argumentExpression)) return { name: base.text, member: value.argumentExpression.text };
}

function bindingsForNode(node: ts.Node, byImport: ReadonlyMap<ts.ImportDeclaration, Binding[]>, explicit: ReadonlySet<string>): Binding[] | undefined {
  if (ts.isImportDeclaration(node)) return byImport.get(node);
  if (!ts.isExportDeclaration(node)) return;
  if (!node.exportClause) return [{ imported: "*", exported: "*", except: [...explicit, "default"] }];
  if (ts.isNamespaceExport(node.exportClause)) return [{ imported: "*", exported: node.exportClause.name.text }];
  return node.exportClause.elements.map(item => ({ imported: (item.propertyName ?? item.name).text, exported: item.name.text }));
}

type Declarations = {
  explicit: Set<string>; imports: Map<string, Origin>; aliases: Map<string, Reference>;
  declared: Set<string>; ambiguous: Set<string>;
  exports: { node: ts.Node; exported: string; ref: Reference; indirect: boolean }[];
};

function collectModuleDeclarations(file: ts.SourceFile, state: Declarations): void {
  const declare = (name: string) => {
    if (state.declared.has(name)) state.ambiguous.add(name);
    state.declared.add(name);
  };
  const variable = (id: ts.BindingName, ref: Reference | undefined, exported: boolean) => {
    if (!ts.isIdentifier(id)) {
      for (const part of id.elements) {
        if (!ts.isBindingElement(part)) continue;
        const key = part.propertyName ?? part.name;
        const member = ts.isObjectBindingPattern(id) && !part.dotDotDotToken && !part.initializer &&
          (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? key.text : undefined;
        variable(part.name, ref && ref.member === undefined && member !== undefined ? { ...ref, member } : undefined, exported);
      }
      return;
    }
    declare(id.text);
    if (ref) state.aliases.set(id.text, ref);
    if (!exported) return;
    state.explicit.add(id.text);
    if (ref) state.exports.push({ node: id, exported: id.text, ref: { name: id.text }, indirect: true });
  };
  for (const node of file.statements) {
    if (ts.isImportDeclaration(node) && node.importClause) {
      const clause = node.importClause;
      const add = (name: string, imported: string, namespace = false, typeOnly = clause.isTypeOnly) => {
        declare(name);
        state.imports.set(name, { declaration: node, imported, namespace, typeOnly });
      };
      if (clause.name) add(clause.name.text, "default");
      const named = clause.namedBindings;
      if (named && ts.isNamespaceImport(named)) add(named.name.text, "*", true);
      else if (named) for (const item of named.elements) add(item.name.text, (item.propertyName ?? item.name).text, false, clause.isTypeOnly || item.isTypeOnly);
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      if (clause && ts.isNamedExports(clause)) for (const item of clause.elements) {
        state.explicit.add(item.name.text);
        if (!node.moduleSpecifier) state.exports.push({ node: item, exported: item.name.text, ref: { name: (item.propertyName ?? item.name).text }, indirect: false });
      }
      else if (clause) state.explicit.add(clause.name.text);
    } else if (ts.isExportAssignment(node)) {
      state.explicit.add("default");
      let expression = node.expression;
      while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
      const ref = reference(expression);
      if (ref && !node.isExportEquals) state.exports.push({ node, exported: "default", ref, indirect: !ts.isIdentifier(expression) });
    } else {
      const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
      const exported = modifiers?.some(item => item.kind === ts.SyntaxKind.ExportKeyword) ?? false;
      if (ts.isVariableStatement(node)) {
        const constant = Boolean(node.declarationList.flags & ts.NodeFlags.Const);
        for (const item of node.declarationList.declarations) variable(item.name, constant && item.initializer ? reference(item.initializer) : undefined, exported);
      } else if (ts.isDeclarationStatement(node)) {
        const name = node.name && ts.isIdentifier(node.name) ? node.name.text : undefined;
        if (name && !ts.isInterfaceDeclaration(node) && !ts.isTypeAliasDeclaration(node)) declare(name);
        if (exported && modifiers?.some(item => item.kind === ts.SyntaxKind.DefaultKeyword)) state.explicit.add("default");
        else if (exported && name) state.explicit.add(name);
      }
    }
  }
}

/** Follow module-scope identities only. Reading a property preserves origin
 * only on an actual namespace import, never on an arbitrary imported object. */
export function exportBindings(file: ts.SourceFile): {
  forNode: (node: ts.Node) => Binding[] | undefined;
  explicit: Set<string>;
  imports: Map<string, Origin>;
  ambiguous: Set<string>;
  declared: Set<string>;
  localForwards: LocalExportForward[];
} {
  const explicit = new Set<string>();
  const imports = new Map<string, Origin>();
  const aliases = new Map<string, Reference>();
  const declared = new Set<string>();
  const ambiguous = new Set<string>();
  const exports: { node: ts.Node; exported: string; ref: Reference; indirect: boolean }[] = [];
  const localForwards: LocalExportForward[] = [];
  const byImport = new Map<ts.ImportDeclaration, Binding[]>();
  collectModuleDeclarations(file, { explicit, imports, aliases, declared, ambiguous, exports });
  for (const entry of exports) {
    let { name, member } = entry.ref;
    const visited = new Set<string>();
    while (aliases.has(name) && !visited.has(name) && !ambiguous.has(name)) {
      visited.add(name);
      const next = aliases.get(name)!;
      if (member !== undefined && next.member !== undefined) break;
      member ??= next.member;
      name = next.name;
    }
    const origin = imports.get(name);
    const indirect = entry.indirect || visited.size > 0;
    if (!origin || ambiguous.has(name) || indirect && origin.typeOnly ||
        member !== undefined && !origin.namespace || !ts.isStringLiteral(origin.declaration.moduleSpecifier)) continue;
    const imported = member ?? origin.imported;
    const { node, exported } = entry;
    localForwards.push({ node, source: origin.declaration.moduleSpecifier.text, imported, exported, indirect });
    const location = file.getLineAndCharacterOfPosition(node.getStart(file));
    const bindings = byImport.get(origin.declaration) ?? [];
    bindings.push({ imported, exported, line: location.line + 1, column: location.character + 1 });
    byImport.set(origin.declaration, bindings);
  }
  const forNode = (node: ts.Node) => bindingsForNode(node, byImport, explicit);
  return { forNode, explicit, localForwards, imports, ambiguous, declared };
}
