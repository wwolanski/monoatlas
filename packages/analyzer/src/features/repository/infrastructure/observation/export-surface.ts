import ts from "typescript";

import type { exportBindings } from "#src/features/repository/infrastructure/observation/export-bindings.js";
import type { SurfaceBinding } from "#src/features/repository/infrastructure/observation/import-facts-cache.types.js";
import { requestOperations } from "#src/features/repository/infrastructure/observation/request-operations.js";

type FunctionNode = ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression | ts.MethodDeclaration;
type Definition = ts.Expression | ts.FunctionDeclaration | ts.MethodDeclaration;
type Relation = SurfaceBinding["relation"];
type Visit = (node: Definition, relation: Relation | "root", hidden: ReadonlySet<string>, extra?: Partial<SurfaceBinding>) => void;

function visitFunctionNode(node: FunctionNode, relation: Relation | "root", hidden: ReadonlySet<string>,
  signature: (node: ts.Node | undefined, hidden?: Set<string>) => void, visit: Visit,
  unwrap: (node: ts.Expression) => ts.Expression, returned: (fn: FunctionNode) => ts.Expression | undefined): void {
  const names = new Set(hidden);
  const hide = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) names.add(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) hide(element.name);
  };
  for (const parameter of node.parameters) hide(parameter.name);
  if (ts.isFunctionExpression(node) && node.name) names.add(node.name.text);
  const typeNames = new Set(node.typeParameters?.map(item => item.name.text));
  for (const parameter of node.parameters) signature(parameter.type, typeNames);
  signature(node.type, typeNames);
  const calls = requestOperations(node);
  if (calls.length > 1) for (const callee of calls) visit(callee, "operation", names, { call: callee.pos });
  const result = returned(node);
  if (!result) return;
  const expression = unwrap(result);
  if (!ts.isCallExpression(expression)) {
    if (relation !== "operation") visit(expression, "property", names);
    return;
  }
  const matches = expression.arguments.length === node.parameters.length && expression.arguments.every((arg, index) => {
    const parameter = node.parameters[index];
    const value = unwrap(ts.isSpreadElement(arg) ? arg.expression : arg);
    return !parameter.initializer && Boolean(parameter.dotDotDotToken) === ts.isSpreadElement(arg) &&
      ts.isIdentifier(parameter.name) && ts.isIdentifier(value) && parameter.name.text === value.text;
  });
  const method = expression.expression;
  if (matches && !(ts.isPropertyAccessExpression(method) && method.name.text === "freeze")) visit(method, "delegate", names);
  else if (ts.isPropertyAccessExpression(method) && ["freeze", "bind"].includes(method.name.text) ||
      !expression.arguments.some(arg => ts.isIdentifier(arg) && names.has(arg.text))) visit(expression, "factory", names);
}

function visitCall(value: ts.CallExpression, hidden: ReadonlySet<string>, visit: Visit,
  bindings: ReturnType<typeof exportBindings>, values: ReadonlyMap<string, Definition>,
  functionNode: (node: Definition) => node is FunctionNode,
  unwrap: (node: ts.Expression) => ts.Expression, returned: (fn: FunctionNode) => ts.Expression | undefined,
  partial: (call: ts.CallExpression) => boolean): void {
  const callee = unwrap(value.expression);
  if (ts.isPropertyAccessExpression(callee) && callee.name.text === "freeze" && ts.isIdentifier(callee.expression) &&
      callee.expression.text === "Object" && !bindings.declared.has("Object") && !hidden.has("Object") && value.arguments.length === 1) {
    visit(value.arguments[0], "property", hidden);
  } else if (ts.isPropertyAccessExpression(callee) && callee.name.text === "bind") {
    if (!partial(value)) visit(callee.expression, "property", hidden);
  } else {
    const local = ts.isIdentifier(callee) && !hidden.has(callee.text) && values.get(callee.text);
    if (local && functionNode(local)) {
      const result = returned(local);
      const slot = result && local.parameters.findIndex(parameter => ts.isIdentifier(parameter.name) &&
        ts.isIdentifier(result) && result.text === parameter.name.text);
      if (slot !== undefined && slot >= 0 && value.arguments[slot]) visit(value.arguments[slot], "property", hidden);
      else visit(local, "factory", hidden);
    } else {
      visit(callee, "factory", hidden, { call: value.pos });
      value.arguments.forEach((arg, parameter) => {
        if (ts.isIdentifier(arg) || ts.isPropertyAccessExpression(arg)) visit(arg, "argument", hidden, { call: value.pos, parameter });
      });
    }
  }
}

/** Record evidence on the original import. Policy and role resolution belong to the graph. */
export function exportSurface(file: ts.SourceFile, bindings: ReturnType<typeof exportBindings>) {
  const rows = new Map<ts.Node, SurfaceBinding[]>();
  const forwarded = new Set(bindings.localForwards.map(item => item.exported));
  const values = new Map<string, Definition>();
  const declarations = new Map<string, ts.Declaration>();
  const entries: { name: string; local: string; site: ts.Node; value?: Definition }[] = [];
  for (const statement of file.statements) {
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exported = modifiers?.some(item => item.kind === ts.SyntaxKind.ExportKeyword);
    const register = (name: string, node: ts.Declaration, value?: Definition) => {
      declarations.set(name, node);
      if (value) values.set(name, value);
      if (exported) entries.push({ name: modifiers?.some(item => item.kind === ts.SyntaxKind.DefaultKeyword) ? "default" : name,
        local: name, site: node });
    };
    if (ts.isVariableStatement(statement)) {
      for (const variable of statement.declarationList.declarations) {
        if (ts.isIdentifier(variable.name)) register(variable.name.text, variable,
          statement.declarationList.flags & ts.NodeFlags.Const ? variable.initializer : undefined);
      }
    } else if (ts.isFunctionDeclaration(statement)) register(statement.name?.text ?? "default", statement, statement);
    else if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) register(statement.name.text, statement);
    else if (ts.isExportAssignment(statement)) entries.push({ name: "default", local: "", value: statement.expression, site: statement });
    else if (ts.isExportDeclaration(statement) && !statement.moduleSpecifier && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      for (const item of statement.exportClause.elements) entries.push({ name: item.name.text, local: (item.propertyName ?? item.name).text, site: item });
    }
  }

  const unwrap = (node: ts.Expression) => {
    while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node)) node = node.expression;
    return node;
  };
  const functionNode = (node: Definition): node is FunctionNode => ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) || ts.isArrowFunction(node) || ts.isFunctionExpression(node);
  const returned = (fn: FunctionNode) => {
    if (!fn.body || !ts.isBlock(fn.body)) return fn.body;
    const statements = fn.body.statements;
    const last = statements.at(-1);
    if (!last || !ts.isReturnStatement(last) || !last.expression) return;
    if (statements.length === 1) return last.expression;
    const first = statements[0];
    if (statements.length !== 2 || !ts.isVariableStatement(first) || !(first.declarationList.flags & ts.NodeFlags.Const) ||
      first.declarationList.declarations.length !== 1) return;
    const variable = first.declarationList.declarations[0];
    const result = unwrap(last.expression);
    if (ts.isIdentifier(variable.name) && ts.isIdentifier(result) && variable.name.text === result.text) return variable.initializer;
  };
  // Binding the receiver alone preserves an implementation. Supplying a
  // separate dependency to a free function removes an argument from its API.
  const partial = (call: ts.CallExpression) => {
    const method = call.expression;
    const [receiver, dependency] = call.arguments;
    return ts.isPropertyAccessExpression(method) && method.name.text === "bind" && ts.isIdentifier(method.expression) &&
      receiver && ts.isIdentifier(receiver) && receiver.text === "undefined" && dependency &&
      (ts.isIdentifier(dependency) || ts.isPropertyAccessExpression(dependency)) && dependency.getText(file) !== method.expression.text;
  };
  for (const entry of entries) {
    const location = file.getLineAndCharacterOfPosition(entry.site.getStart(file));
    const emit = (node: ts.Node, imported: string, relation: Relation, extra: Partial<SurfaceBinding> = {}) => {
      const row = { exported: entry.name, imported, relation, line: location.line + 1, column: location.character + 1, ...extra };
      const list = rows.get(node) ?? [];
      list.push(row);
      rows.set(node, list);
    };
    const seenTypes = new Set<ts.Node>();
    const signature = (node: ts.Node | undefined, hidden = new Set<string>()) => {
      if (!node || seenTypes.has(node) || seenTypes.size > 512) return;
      seenTypes.add(node);
      if ("typeParameters" in node && Array.isArray(node.typeParameters)) {
        hidden = new Set([...hidden, ...node.typeParameters.map((type: ts.TypeParameterDeclaration) => type.name.text)]);
      }
      if (ts.isImportTypeNode(node)) emit(node, node.qualifier?.getText(file).split(".")[0] ?? "*", "signature");
      if (ts.isTypeReferenceNode(node) || ts.isTypeQueryNode(node) || ts.isExpressionWithTypeArguments(node)) {
        const name = ts.isTypeQueryNode(node) ? node.exprName : ts.isTypeReferenceNode(node) ? node.typeName : node.expression;
        const [base, member] = name.getText(file).split(".");
        if (!hidden.has(base) && !bindings.ambiguous.has(base)) {
          const ref = bindings.imports.get(base);
          if (ref) emit(ref.declaration, ref.namespace ? member ?? "*" : ref.imported, "signature");
          const local = declarations.get(base);
          if (local && (ts.isTypeAliasDeclaration(local) || ts.isInterfaceDeclaration(local))) signature(local, hidden);
        }
      }
      ts.forEachChild(node, child => signature(child, hidden));
    };
    const declaration = declarations.get(entry.local);
    if (declaration && (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration))) signature(declaration);
    if (declaration && ts.isVariableDeclaration(declaration)) {
      const { initializer, type } = declaration;
      // A type projection on a partially applied function may describe the
      // remaining arguments. Syntax alone cannot equate it with the original.
      const projection = initializer && ts.isCallExpression(initializer) && partial(initializer) &&
        type && ts.isTypeReferenceNode(type) && type.typeArguments?.length === 1 &&
        ts.isTypeQueryNode(type.typeArguments[0]) && ts.isPropertyAccessExpression(initializer.expression) &&
        type.typeArguments[0].exprName.getText(file) === initializer.expression.expression.getText(file);
      if (!projection) signature(type);
    }

    const visiting = new Set<ts.Node>();
    let budget = 256;
    const visit: Visit = (node, relation, hidden,
      extra: Partial<SurfaceBinding> = {}) => {
      if (visiting.size >= 48 || visiting.has(node) || --budget < 0) return;
      visiting.add(node);
      try {
        if (functionNode(node)) {
          visitFunctionNode(node, relation, hidden, signature, visit, unwrap, returned);
          return;
        }
        const value = unwrap(node);
        if (ts.isIdentifier(value)) {
          if (hidden.has(value.text) || bindings.ambiguous.has(value.text)) return;
          const ref = bindings.imports.get(value.text);
          if (ref && !ref.typeOnly && relation !== "root") {
            if (ref.namespace && extra.member && !extra.member.includes(".")) {
              const { member, ...rest } = extra;
              emit(ref.declaration, member, relation, rest);
            } else emit(ref.declaration, ref.imported, relation, extra);
          }
          const local = values.get(value.text);
          if (local && relation !== "operation" && (relation !== "argument" || ts.isIdentifier(local) || ts.isPropertyAccessExpression(local))) {
            visit(local, relation, new Set(), extra);
          }
        } else if (ts.isObjectLiteralExpression(value)) {
          const keys = new Set<string>();
          for (const property of [...value.properties].reverse()) {
            if (ts.isSpreadAssignment(property)) {
              if (!keys.size) visit(property.expression, "property", hidden);
              break;
            }
            if (!property.name || ts.isComputedPropertyName(property.name)) break;
            const key = property.name.getText(file).replace(/^['"]|['"]$/g, "");
            if (keys.has(key)) continue;
            keys.add(key);
            if (extra.member && extra.member !== key) continue;
            if (ts.isPropertyAssignment(property)) visit(property.initializer, "property", hidden);
            else if (ts.isShorthandPropertyAssignment(property)) visit(property.name, "property", hidden);
            else if (ts.isMethodDeclaration(property)) visit(property, "property", hidden);
          }
        } else if (ts.isPropertyAccessExpression(value) || ts.isElementAccessExpression(value)) {
          const key = ts.isPropertyAccessExpression(value) ? value.name.text :
            ts.isStringLiteralLike(value.argumentExpression) ? value.argumentExpression.text : undefined;
          if (!key) visit(value.expression, "dynamic", hidden);
          else visit(value.expression, relation === "root" ? "property" : relation, hidden,
            { ...extra, member: extra.member ? key + "." + extra.member : key });
        } else if (ts.isNewExpression(value)) visit(value.expression, "instance", hidden);
        else if (ts.isCallExpression(value)) {
          visitCall(value, hidden, visit, bindings, values, functionNode, unwrap, returned, partial);
        } else if (functionNode(value)) visit(value, relation, hidden, extra);
      } finally { visiting.delete(node); }
    };
    const value = entry.value ?? values.get(entry.local);
    if (value && !forwarded.has(entry.name) && !bindings.ambiguous.has(entry.local)) visit(value, "root", new Set());
  }
  return (node: ts.Node): SurfaceBinding[] | undefined => rows.get(node);
}
