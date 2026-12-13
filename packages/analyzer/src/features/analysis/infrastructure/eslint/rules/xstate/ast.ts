import { AST_NODE_TYPES, TSESLint } from "@typescript-eslint/utils";

import type { Context, Node } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/xstate/ast.types.js";

import type { TSESTree } from "@typescript-eslint/utils";

export function unwrap(node: Input): Node | undefined {
  while (node?.type === AST_NODE_TYPES.TSAsExpression || node?.type === AST_NODE_TYPES.TSSatisfiesExpression ||
    node?.type === AST_NODE_TYPES.TSNonNullExpression || node?.type === AST_NODE_TYPES.ChainExpression) node = node.expression;
  return node ?? undefined;
}

export function key(property: TSESTree.Property | TSESTree.SpreadElement): string | null {
  if (property?.type !== AST_NODE_TYPES.Property || property.computed || property.kind !== "init") return null;
  return property.key.type === AST_NODE_TYPES.Identifier ? property.key.name : String("value" in property.key ? property.key.value : undefined);
}

export function properties(node: Input): TSESTree.ObjectLiteralElement[] {
  const object = unwrap(node);
  return object?.type === AST_NODE_TYPES.ObjectExpression ? object.properties : [];
}

export function complete(node: Input): boolean {
  return unwrap(node)?.type === AST_NODE_TYPES.ObjectExpression && properties(node).every((property) => key(property) !== null);
}

// Only a final, explicit property can survive unknown spread/computed writes.
export function property(node: Input, name: string | null): TSESTree.Property | undefined {
  let found;
  for (const item of properties(node)) {
    if (key(item) === null) found = undefined;
    else if (item.type === AST_NODE_TYPES.Property && key(item) === name) found = item;
  }
  return found;
}

export const value = (node: Input, name: string): TSESTree.Node | undefined => unwrap(property(node, name)?.value);
export function string(node: Input): string | undefined {
  const literal = unwrap(node);
  return literal?.type === AST_NODE_TYPES.Literal && typeof literal.value === "string" ? literal.value : undefined;
}

function variable(context: Context, node: Input) {
  if (node?.type !== AST_NODE_TYPES.Identifier) return null;
  for (let scope: TSESLint.Scope.Scope | null = context.sourceCode.getScope(node); scope; scope = scope.upper) {
    const found = scope.set.get(node.name);
    if (found) return found;
  }
  return null;
}

export function initializer(context: Context, node: Input): Input {
  node = unwrap(node);
  const binding = variable(context, node);
  const definition = binding?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.Variable || definition.parent.kind !== "const" || definition.node.id.type !== AST_NODE_TYPES.Identifier) return null;
  if (binding?.references.some((reference) => reference.isWrite() && !reference.init)) return null;
  return unwrap(definition.node.init);
}

export function importedApi(context: Context, node: Input): string | null {
  node = unwrap(node);
  const member = node?.type === AST_NODE_TYPES.MemberExpression && !node.computed ? node : null;
  const binding = variable(context, member ? member.object : node);
  const definition = binding?.defs[0];
  if (definition?.type !== TSESLint.Scope.DefinitionType.ImportBinding || definition.parent.type !== AST_NODE_TYPES.ImportDeclaration || definition.parent.source.value !== "xstate" || definition.parent.importKind === "type" || ("importKind" in definition.node && definition.node.importKind === "type")) return null;
  if (member) return definition.node.type === AST_NODE_TYPES.ImportNamespaceSpecifier ? member.property.name : null;
  return definition.node.type === AST_NODE_TYPES.ImportSpecifier && definition.node.imported.type === AST_NODE_TYPES.Identifier ? definition.node.imported.name : null;
}

export function setupCall(context: Context, node: Input): TSESTree.CallExpression | null {
  node = unwrap(node);
  if (node?.type === AST_NODE_TYPES.Identifier) node = initializer(context, node);
  return node?.type === AST_NODE_TYPES.CallExpression && importedApi(context, node.callee) === "setup" ? node : null;
}

export function machineCall(context: Context, node: TSESTree.CallExpression): boolean {
  if (importedApi(context, node.callee) === "createMachine") return true;
  const callee = unwrap(node.callee);
  return callee?.type === AST_NODE_TYPES.MemberExpression && !callee.computed && callee.property.name === "createMachine" && Boolean(setupCall(context, callee.object));
}

export function transitions(state: Input): { node: Node; kind: string; }[] {
  const result: { node: Node; kind: string }[] = [];
  const add = (node: Input, kind: string): void => {
    node = unwrap(node);
    if (node?.type === AST_NODE_TYPES.ArrayExpression) node.elements.forEach((item) => add(item, kind));
    else if (node) result.push({ node, kind });
  };
  for (const name of ["on", "after"]) {
    const eventMap = value(state, name);
    for (const item of properties(eventMap)) if (key(item) !== null && property(eventMap, key(item)) === item) add(item.value, name);
  }
  for (const name of ["always", "onDone"]) add(value(state, name), name);
  const invoke = value(state, "invoke");
  for (const actor of invoke?.type === AST_NODE_TYPES.ArrayExpression ? invoke.elements : [invoke]) {
    for (const name of ["onDone", "onError", "onSnapshot"]) add(value(actor, name), `invoke.${name}`);
  }
  return result;
}

export function targets(transition: Node): Node[] {
  const target = transition.type === AST_NODE_TYPES.ObjectExpression ? value(transition, "target") : transition;
  return target?.type === AST_NODE_TYPES.ArrayExpression ? target.elements.filter((element) => element !== null) : target ? [target] : [];
}
