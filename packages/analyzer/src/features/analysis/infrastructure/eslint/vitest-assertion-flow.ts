import { AST_NODE_TYPES, TSESLint, type TSESTree } from "@typescript-eslint/utils";

type Node = TSESTree.Node;
type Context = TSESLint.RuleContext<string, readonly unknown[]>;
type Report = Parameters<Context["report"]>[0] & { node?: Node };
type Rule = { create(context: Context, ...options: unknown[]): unknown };

const NODE_WRAPPERS = new Set([
  "ChainExpression",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

function unwrap(node: Node | null | undefined) {
  while (node && NODE_WRAPPERS.has(node.type) && "expression" in node && typeof node.expression === "object") node = node.expression;
  return node;
}

function scopeFor(context: Context, identifier: Node) {
  if (identifier.type !== AST_NODE_TYPES.Identifier) return null;
  const sourceCode = context.sourceCode ?? context.getSourceCode();
  for (let scope: ReturnType<Context["sourceCode"]["getScope"]> | null = sourceCode.getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable;
  }
  return null;
}

function vitestExpectBinding(context: Context, identifier: Node) {
  const variable = scopeFor(context, identifier);
  for (const definition of variable?.defs ?? []) {
    const declaration = definition.parent;
    if (definition.type !== TSESLint.Scope.DefinitionType.ImportBinding || declaration?.type !== AST_NODE_TYPES.ImportDeclaration || declaration.source?.value !== "vitest" ||
        declaration.importKind === "type" || ("importKind" in definition.node && definition.node.importKind === "type")) continue;
    if (definition.node?.type === AST_NODE_TYPES.ImportNamespaceSpecifier) return "namespace";
    if (definition.node?.type === AST_NODE_TYPES.ImportSpecifier) {
      const imported = definition.node.imported;
      if (("name" in imported ? imported.name : imported.value) === "expect") return "named";
    }
  }
  return null;
}

function isVitestExpectCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional) return false;
  const callee = unwrap(node.callee);
  return (callee?.type === AST_NODE_TYPES.Identifier && vitestExpectBinding(context, callee) === "named") ||
    (callee?.type === AST_NODE_TYPES.MemberExpression && !callee.computed && !callee.optional &&
      callee.property.type === AST_NODE_TYPES.Identifier && callee.property.name === "expect" &&
      callee.object.type === AST_NODE_TYPES.Identifier && vitestExpectBinding(context, callee.object) === "namespace");
}

function rootExpectCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  while (node?.type === AST_NODE_TYPES.MemberExpression && !node.computed && !node.optional) node = unwrap(node.object);
  return isVitestExpectCall(context, node) ? node : null;
}

function isDirectAsyncAssertion(context: Context, initializer: Node | null | undefined) {
  const expression = unwrap(initializer);
  if (expression?.type !== AST_NODE_TYPES.CallExpression || expression.optional) return false;
  const callee = unwrap(expression.callee);
  if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.optional ||
      callee.property.type !== AST_NODE_TYPES.Identifier || !rootExpectCall(context, callee.object)) return false;
  if (["toReject", "toResolve"].includes(callee.property.name)) return true;
  if (!callee.property.name.startsWith("to")) return false;
  for (let current = unwrap(callee.object); current?.type === AST_NODE_TYPES.MemberExpression; current = unwrap(current.object)) {
    if (!current.computed && !current.optional && current.property.type === AST_NODE_TYPES.Identifier &&
        ["resolves", "rejects"].includes(current.property.name)) return true;
  }
  return false;
}

function declarationFor(context: Context, reportNode: Node | undefined) {
  for (let current = reportNode; current; current = current.parent) {
    if (current.type === AST_NODE_TYPES.VariableDeclarator) return current;
    if (["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "Program"].includes(current.type)) return null;
  }
  return null;
}

function promiseAllCall(context: Context, identifier: Node) {
  const array = identifier.parent;
  if (identifier.type !== AST_NODE_TYPES.Identifier || array?.type !== AST_NODE_TYPES.ArrayExpression || !array.elements.includes(identifier)) return null;
  const call = array.parent;
  if (call?.type !== AST_NODE_TYPES.CallExpression || call.arguments[0] !== array || call.optional) return null;
  const callee = unwrap(call.callee);
  if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.optional ||
      callee.property.type !== AST_NODE_TYPES.Identifier || callee.property.name !== "all" ||
      callee.object.type !== AST_NODE_TYPES.Identifier || callee.object.name !== "Promise") return null;
  const promiseBinding = scopeFor(context, callee.object);
  if (promiseBinding?.defs?.length) return null;
  return call;
}

function isObservedPromiseAll(call: Node) {
  let current: Node = call;
  while (current.parent && NODE_WRAPPERS.has(current.parent.type) && "expression" in current.parent && current.parent.expression === current) current = current.parent;
  if (current.parent?.type === AST_NODE_TYPES.AwaitExpression && current.parent.argument === current) return true;
  return current.parent?.type === AST_NODE_TYPES.ReturnStatement && current.parent.argument === current;
}

function enclosingFunction(node: Node | null | undefined) {
  for (let current = node; current; current = current.parent) {
    if (["ArrowFunctionExpression", "FunctionDeclaration", "FunctionExpression"].includes(current.type)) return current;
  }
  return null;
}

function allReadsAreObserved(context: Context, variable: ReturnType<typeof scopeFor>, declaration: Node) {
  if (!variable || variable.references.some((reference) => reference.isWrite() && !reference.init)) return false;
  const declarationFunction = enclosingFunction(declaration);
  const reads = variable.references.filter((reference) => reference.isRead());
  return reads.length > 0 && reads.every((reference) => {
    if (enclosingFunction(reference.identifier) !== declarationFunction) return false;
    const call = promiseAllCall(context, reference.identifier);
    return call !== null && isObservedPromiseAll(call);
  });
}

function isObservedStoredAssertion(context: Context, descriptor: Report) {
  const reportNode = descriptor.node;
  const declaration = declarationFor(context, reportNode);
  if (!declaration || declaration.id.type !== AST_NODE_TYPES.Identifier || !declaration.init) return false;
  const declarationStatement = declaration.parent;
  if (declarationStatement?.type !== AST_NODE_TYPES.VariableDeclaration || declarationStatement.kind !== "const") return false;
  const initializer = unwrap(declaration.init);
  if (!isDirectAsyncAssertion(context, initializer) || unwrap(reportNode) !== initializer) return false;
  const variable = scopeFor(context, declaration.id);
  if (!variable || variable.defs.length !== 1 || variable.defs[0].node !== declaration) return false;
  return allReadsAreObserved(context, variable, declaration);
}

/** Adapt Vitest valid-expect for stored async assertions observed by Promise.all. */
export function withObservedVitestAssertions(rule: Rule): Rule {
  if (!rule || typeof rule.create !== "function") return rule;
  return {
    ...rule,
    create(context: Context, ...options: unknown[]) {
      const proxy = Object.create(context) as Context;
      Object.defineProperty(proxy, "report", {
        configurable: true,
        value(descriptor: Report) {
          const trackedAsyncMessage = ["asyncMustBeAwaited", "promisesWithAsyncAssertionsMustBeAwaited"].includes(descriptor.messageId);
          if (trackedAsyncMessage && isObservedStoredAssertion(context, descriptor)) return;
          context.report(descriptor);
        },
      });
      return rule.create(proxy, ...options);
    },
  };
}
