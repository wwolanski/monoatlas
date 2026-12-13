import { AST_NODE_TYPES, TSESLint, type TSESTree } from "@typescript-eslint/utils";

type Node = TSESTree.Node;
type Context = TSESLint.RuleContext<string, readonly unknown[]>;
type Report = Parameters<Context["report"]>[0] & { node?: Node };
type Rule = { create(context: Context, ...options: unknown[]): unknown };

const ASYMMETRIC_MATCHERS = new Set([
  "any",
  "anything",
  "arrayContaining",
  "closeTo",
  "objectContaining",
  "schemaMatching",
  "stringContaining",
  "stringMatching",
  "toBeOneOf",
  "toSatisfy",
]);

const EXPECTED_ARGUMENTS = new Map<string, number[] | { from: number }>([
  ["toBe", [0]],
  ["toBeCloseTo", [0]],
  ["toBeGreaterThan", [0]],
  ["toBeGreaterThanOrEqual", [0]],
  ["toBeInstanceOf", [0]],
  ["toBeLessThan", [0]],
  ["toBeLessThanOrEqual", [0]],
  ["toBeOneOf", [0]],
  ["toContain", [0]],
  ["toContainEqual", [0]],
  ["toEqual", [0]],
  ["toHaveBeenCalledWith", { from: 0 }],
  ["toHaveBeenCalledExactlyOnceWith", { from: 0 }],
  ["toHaveBeenLastCalledWith", { from: 0 }],
  ["toHaveBeenNthCalledWith", { from: 1 }],
  ["toHaveLastReturnedWith", [0]],
  ["toHaveNthReturnedWith", [1]],
  ["toHaveProperty", [1]],
  ["toHaveReturnedWith", [0]],
  ["toMatch", [0]],
  ["toMatchObject", [0]],
  ["toSatisfy", [0]],
  ["toStrictEqual", [0]],
]);

const VITEST_MOCK_CONFIG_METHODS = new Set([
  "mockClear",
  "mockImplementation",
  "mockImplementationOnce",
  "mockName",
  "mockRejectedValue",
  "mockRejectedValueOnce",
  "mockReset",
  "mockResolvedValue",
  "mockResolvedValueOnce",
  "mockRestore",
  "mockReturnThis",
  "mockReturnValue",
  "mockReturnValueOnce",
]);

const WRAPPERS = new Set([
  "ChainExpression",
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

function unwrap(node: Node | null | undefined) {
  while (node && WRAPPERS.has(node.type) && "expression" in node && typeof node.expression === "object") node = node.expression;
  return node;
}

function unwrapAssertionValue(node: Node | null | undefined) {
  while (node && ["ChainExpression", "ParenthesizedExpression"].includes(node.type) && "expression" in node && typeof node.expression === "object") node = node.expression;
  return node;
}

function sourceCode(context: Context) {
  return context.sourceCode ?? context.getSourceCode();
}

function variableFor(context: Context, identifier: Node) {
  if (identifier?.type !== AST_NODE_TYPES.Identifier) return null;
  for (let scope: ReturnType<Context["sourceCode"]["getScope"]> | null = sourceCode(context).getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable;
  }
  return null;
}

function importedVitestName(context: Context, identifier: Node) {
  const variable = variableFor(context, identifier);
  for (const definition of variable?.defs ?? []) {
    const declaration = definition.parent;
    if (definition.type !== TSESLint.Scope.DefinitionType.ImportBinding || declaration?.type !== AST_NODE_TYPES.ImportDeclaration ||
        declaration.source?.value !== "vitest" || declaration.importKind === "type" ||
        ("importKind" in definition.node && definition.node.importKind === "type")) continue;
    if (definition.node?.type === AST_NODE_TYPES.ImportSpecifier) {
      const imported = definition.node.imported;
      return "name" in imported ? imported.name : imported.value ?? null;
    }
    if (definition.node?.type === AST_NODE_TYPES.ImportNamespaceSpecifier) return "*";
  }
  return null;
}

function isVitestNamespaceMember(context: Context, node: Node | null | undefined, name: string) {
  node = unwrap(node);
  return node?.type === AST_NODE_TYPES.MemberExpression && !node.computed && !node.optional &&
    node.property.type === AST_NODE_TYPES.Identifier && node.property.name === name &&
    importedVitestName(context, node.object) === "*";
}

function isVitestExpectRoot(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  return node?.type === AST_NODE_TYPES.Identifier && importedVitestName(context, node) === "expect" ||
    isVitestNamespaceMember(context, node, "expect");
}

function isVitestExpectCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional) return false;
  const callee = unwrap(node.callee);
  if (isVitestExpectRoot(context, callee)) return true;
  return callee?.type === AST_NODE_TYPES.MemberExpression && !callee.computed && !callee.optional &&
    ["soft", "poll"].includes(callee.property.name) && isVitestExpectRoot(context, callee.object);
}

function isVitestViMockedCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional) return false;
  const callee = unwrap(node.callee);
  if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.optional ||
      callee.property.type !== AST_NODE_TYPES.Identifier || callee.property.name !== "mocked") return false;
  return (callee.object.type === AST_NODE_TYPES.Identifier && importedVitestName(context, callee.object) === "vi") ||
    isVitestNamespaceMember(context, callee.object, "vi");
}

function rootExpectCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  while (node?.type === AST_NODE_TYPES.MemberExpression && !node.computed && !node.optional) node = unwrap(node.object);
  return isVitestExpectCall(context, node) ? node : null;
}

function expectationMatcherCall(context: Context, call: Node) {
  if (call?.type !== AST_NODE_TYPES.CallExpression || call.optional) return false;
  const callee = unwrap(call.callee);
  if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.optional ||
      callee.property.type !== AST_NODE_TYPES.Identifier || !callee.property.name.startsWith("to")) return false;
  return Boolean(rootExpectCall(context, callee.object));
}

function contains(ancestor: Node, node: Node | null | undefined) {
  for (let current = node; current; current = current.parent) if (current === ancestor) return true;
  return false;
}

function hasAssertionMatcher(context: Context, expectCall: Node) {
  for (let current = expectCall; current?.parent; current = current.parent) {
    const parent = current.parent;
    if (parent.type === AST_NODE_TYPES.MemberExpression && parent.object === current && !parent.optional) continue;
    if (parent.type === AST_NODE_TYPES.CallExpression && parent.callee === current) {
      if (expectationMatcherCall(context, parent)) return true;
      continue;
    }
    if (WRAPPERS.has(parent.type) && "expression" in parent && parent.expression === current) continue;
    return false;
  }
  return false;
}

function isVitestExpectationInput(context: Context, node: Node | null | undefined) {
  if (node?.type !== AST_NODE_TYPES.MemberExpression || node.computed) return false;
  let input: Node = node;
  while (input.parent?.type === AST_NODE_TYPES.ChainExpression && input.parent.expression === input) input = input.parent;
  const expectCall = input.parent;
  if (expectCall?.type !== AST_NODE_TYPES.CallExpression || expectCall.optional || expectCall.arguments[0] !== input ||
      !isVitestExpectCall(context, expectCall)) return false;
  return hasAssertionMatcher(context, expectCall);
}

function isVitestMockConfiguration(context: Context, node: Node | null | undefined) {
  if (node?.type !== AST_NODE_TYPES.MemberExpression || node.computed || node.optional) return false;
  const mockedCall = node.parent;
  if (mockedCall?.type !== AST_NODE_TYPES.CallExpression || mockedCall.arguments[0] !== node ||
      !isVitestViMockedCall(context, mockedCall)) return false;
  const configurationMember = mockedCall.parent;
  if (configurationMember?.type !== AST_NODE_TYPES.MemberExpression || configurationMember.object !== mockedCall ||
      configurationMember.computed || configurationMember.optional || configurationMember.property.type !== AST_NODE_TYPES.Identifier) return false;
  const configurationCall = configurationMember.parent;
  return configurationCall?.type === AST_NODE_TYPES.CallExpression && !configurationCall.optional &&
    configurationCall.callee === configurationMember && VITEST_MOCK_CONFIG_METHODS.has(configurationMember.property.name);
}

function isAsymmetricMatcherCall(context: Context, node: Node | null | undefined) {
  node = unwrap(node);
  if (node?.type !== AST_NODE_TYPES.CallExpression || node.optional) return false;
  const callee = unwrap(node.callee);
  if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.computed || callee.optional ||
      callee.property.type !== AST_NODE_TYPES.Identifier || !ASYMMETRIC_MATCHERS.has(callee.property.name)) return false;
  const object = unwrap(callee.object);
  if (isVitestExpectRoot(context, object)) return true;
  return object?.type === AST_NODE_TYPES.MemberExpression && !object.computed && !object.optional &&
    object.property.type === AST_NODE_TYPES.Identifier && object.property.name === "not" &&
    isVitestExpectRoot(context, object.object);
}

function assignmentSource(node: Node | null | undefined) {
  if (node?.type === AST_NODE_TYPES.VariableDeclarator) return node.init;
  if (node?.type === AST_NODE_TYPES.AssignmentExpression) return node.right;
  if (node?.type === AST_NODE_TYPES.Property || node?.type === AST_NODE_TYPES.PropertyDefinition || node?.type === AST_NODE_TYPES.AccessorProperty) {
    return node.value;
  }
  return null;
}

function isExpectedAsymmetricMatcher(context: Context, descriptor: Report) {
  if (descriptor.node?.type === AST_NODE_TYPES.AssignmentExpression) return false;
  const matcher = unwrapAssertionValue(assignmentSource(descriptor.node));
  if (!matcher || !isAsymmetricMatcherCall(context, matcher)) return false;
  for (let current = matcher.parent; current; current = current.parent) {
    if (["VariableDeclarator", "AssignmentExpression", "PropertyDefinition", "AccessorProperty", "FunctionExpression",
      "FunctionDeclaration", "ArrowFunctionExpression", "ClassExpression", "ClassDeclaration", "StaticBlock"].includes(current.type)) return false;
    if (current.type !== AST_NODE_TYPES.CallExpression || !expectationMatcherCall(context, current)) continue;
    const callee = unwrap(current.callee);
    if (callee?.type !== AST_NODE_TYPES.MemberExpression || callee.property.type !== AST_NODE_TYPES.Identifier) continue;
    const specification = EXPECTED_ARGUMENTS.get(callee.property.name);
    const indices = Array.isArray(specification) ? specification
      : specification ? Array.from({ length: Math.max(0, current.arguments.length - specification.from) },
        (_, index) => index + specification.from) : [];
    if (indices.some((index) => current.arguments[index] && contains(current.arguments[index], matcher))) return true;
  }
  return false;
}

function withReportFilter(rule: Rule, shouldSuppress: (context: Context, descriptor: Report) => boolean) {
  if (!rule || typeof rule.create !== "function") return rule;
  return {
    ...rule,
    create(context: Context, ...options: unknown[]) {
      const proxy = Object.create(context) as Context;
      Object.defineProperty(proxy, "report", {
        configurable: true,
        value(descriptor: Report) {
          if (!shouldSuppress(context, descriptor)) context.report(descriptor);
        },
      });
      return rule.create(proxy, ...options);
    },
  };
}

/** Keep typed ESLint rule IDs and behavior, with narrow Vitest assertion-context exceptions. */
export function createVitestTypedContextRules(rules: Record<string, unknown>): { "unbound-method": Rule; "no-unsafe-assignment": Rule; } {
  return {
    "unbound-method": withReportFilter(rules["unbound-method"] as Rule, (context, descriptor) =>
      isVitestExpectationInput(context, descriptor.node) || isVitestMockConfiguration(context, descriptor.node)),
    "no-unsafe-assignment": withReportFilter(rules["no-unsafe-assignment"] as Rule, (context, descriptor) =>
      isExpectedAsymmetricMatcher(context, descriptor)),
  };
}
