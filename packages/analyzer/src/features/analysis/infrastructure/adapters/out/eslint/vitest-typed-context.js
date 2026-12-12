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

const EXPECTED_ARGUMENTS = new Map([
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

function unwrap(node) {
  while (node && WRAPPERS.has(node.type)) node = node.expression;
  return node;
}

function unwrapAssertionValue(node) {
  while (node && ["ChainExpression", "ParenthesizedExpression"].includes(node.type)) node = node.expression;
  return node;
}

function sourceCode(context) {
  return context.sourceCode ?? context.getSourceCode();
}

function variableFor(context, identifier) {
  if (identifier?.type !== "Identifier") return null;
  for (let scope = sourceCode(context).getScope(identifier); scope; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable) return variable;
  }
  return null;
}

function importedVitestName(context, identifier) {
  const variable = variableFor(context, identifier);
  for (const definition of variable?.defs ?? []) {
    const declaration = definition.parent;
    if (definition.type !== "ImportBinding" || declaration?.type !== "ImportDeclaration" ||
        declaration.source?.value !== "vitest" || declaration.importKind === "type" ||
        definition.node?.importKind === "type") continue;
    if (definition.node?.type === "ImportSpecifier") {
      const imported = definition.node.imported;
      return imported?.name ?? imported?.value ?? null;
    }
    if (definition.node?.type === "ImportNamespaceSpecifier") return "*";
  }
  return null;
}

function isVitestNamespaceMember(context, node, name) {
  node = unwrap(node);
  return node?.type === "MemberExpression" && !node.computed && !node.optional &&
    node.property.type === "Identifier" && node.property.name === name &&
    importedVitestName(context, node.object) === "*";
}

function isVitestExpectRoot(context, node) {
  node = unwrap(node);
  return node?.type === "Identifier" && importedVitestName(context, node) === "expect" ||
    isVitestNamespaceMember(context, node, "expect");
}

function isVitestExpectCall(context, node) {
  node = unwrap(node);
  if (node?.type !== "CallExpression" || node.optional) return false;
  const callee = unwrap(node.callee);
  if (isVitestExpectRoot(context, callee)) return true;
  return callee?.type === "MemberExpression" && !callee.computed && !callee.optional &&
    ["soft", "poll"].includes(callee.property.name) && isVitestExpectRoot(context, callee.object);
}

function isVitestViMockedCall(context, node) {
  node = unwrap(node);
  if (node?.type !== "CallExpression" || node.optional) return false;
  const callee = unwrap(node.callee);
  if (callee?.type !== "MemberExpression" || callee.computed || callee.optional ||
      callee.property.type !== "Identifier" || callee.property.name !== "mocked") return false;
  return (callee.object.type === "Identifier" && importedVitestName(context, callee.object) === "vi") ||
    isVitestNamespaceMember(context, callee.object, "vi");
}

function rootExpectCall(context, node) {
  node = unwrap(node);
  while (node?.type === "MemberExpression" && !node.computed && !node.optional) node = unwrap(node.object);
  return isVitestExpectCall(context, node) ? node : null;
}

function expectationMatcherCall(context, call) {
  if (call?.type !== "CallExpression" || call.optional) return false;
  const callee = unwrap(call.callee);
  if (callee?.type !== "MemberExpression" || callee.computed || callee.optional ||
      callee.property.type !== "Identifier" || !callee.property.name.startsWith("to")) return false;
  return Boolean(rootExpectCall(context, callee.object));
}

function contains(ancestor, node) {
  for (let current = node; current; current = current.parent) if (current === ancestor) return true;
  return false;
}

function hasAssertionMatcher(context, expectCall) {
  for (let current = expectCall; current?.parent; current = current.parent) {
    const parent = current.parent;
    if (parent.type === "MemberExpression" && parent.object === current && !parent.optional) continue;
    if (parent.type === "CallExpression" && parent.callee === current) {
      if (expectationMatcherCall(context, parent)) return true;
      continue;
    }
    if (WRAPPERS.has(parent.type) && parent.expression === current) continue;
    return false;
  }
  return false;
}

function isVitestExpectationInput(context, node) {
  if (node?.type !== "MemberExpression" || node.computed) return false;
  let input = node;
  while (input.parent?.type === "ChainExpression" && input.parent.expression === input) input = input.parent;
  const expectCall = input.parent;
  if (expectCall?.type !== "CallExpression" || expectCall.optional || expectCall.arguments[0] !== input ||
      !isVitestExpectCall(context, expectCall)) return false;
  return hasAssertionMatcher(context, expectCall);
}

function isVitestMockConfiguration(context, node) {
  if (node?.type !== "MemberExpression" || node.computed || node.optional) return false;
  const mockedCall = node.parent;
  if (mockedCall?.type !== "CallExpression" || mockedCall.arguments[0] !== node ||
      !isVitestViMockedCall(context, mockedCall)) return false;
  const configurationMember = mockedCall.parent;
  if (configurationMember?.type !== "MemberExpression" || configurationMember.object !== mockedCall ||
      configurationMember.computed || configurationMember.optional || configurationMember.property.type !== "Identifier") return false;
  const configurationCall = configurationMember.parent;
  return configurationCall?.type === "CallExpression" && !configurationCall.optional &&
    configurationCall.callee === configurationMember && VITEST_MOCK_CONFIG_METHODS.has(configurationMember.property.name);
}

function isAsymmetricMatcherCall(context, node) {
  node = unwrap(node);
  if (node?.type !== "CallExpression" || node.optional) return false;
  const callee = unwrap(node.callee);
  if (callee?.type !== "MemberExpression" || callee.computed || callee.optional ||
      callee.property.type !== "Identifier" || !ASYMMETRIC_MATCHERS.has(callee.property.name)) return false;
  const object = unwrap(callee.object);
  if (isVitestExpectRoot(context, object)) return true;
  return object?.type === "MemberExpression" && !object.computed && !object.optional &&
    object.property.type === "Identifier" && object.property.name === "not" &&
    isVitestExpectRoot(context, object.object);
}

function assignmentSource(node) {
  if (node?.type === "VariableDeclarator") return node.init;
  if (node?.type === "AssignmentExpression") return node.right;
  if (node?.type === "Property" || node?.type === "PropertyDefinition" || node?.type === "AccessorProperty") {
    return node.value;
  }
  return null;
}

function isExpectedAsymmetricMatcher(context, descriptor) {
  if (descriptor.node?.type === "AssignmentExpression") return false;
  const matcher = unwrapAssertionValue(assignmentSource(descriptor.node));
  if (!isAsymmetricMatcherCall(context, matcher)) return false;
  for (let current = matcher.parent; current; current = current.parent) {
    if (["VariableDeclarator", "AssignmentExpression", "PropertyDefinition", "AccessorProperty", "FunctionExpression",
      "FunctionDeclaration", "ArrowFunctionExpression", "ClassExpression", "ClassDeclaration", "StaticBlock"].includes(current.type)) return false;
    if (current.type !== "CallExpression" || !expectationMatcherCall(context, current)) continue;
    const callee = unwrap(current.callee);
    const specification = EXPECTED_ARGUMENTS.get(callee.property.name);
    const indices = Array.isArray(specification) ? specification
      : specification ? Array.from({ length: Math.max(0, current.arguments.length - specification.from) },
        (_, index) => index + specification.from) : [];
    if (indices.some((index) => current.arguments[index] && contains(current.arguments[index], matcher))) return true;
  }
  return false;
}

function withReportFilter(rule, shouldSuppress) {
  if (!rule || typeof rule.create !== "function") return rule;
  return {
    ...rule,
    create(context, ...options) {
      const proxy = Object.create(context);
      Object.defineProperty(proxy, "report", {
        configurable: true,
        value(descriptor) {
          if (!shouldSuppress(context, descriptor)) context.report(descriptor);
        },
      });
      return rule.create(proxy, ...options);
    },
  };
}

/** Keep typed ESLint rule IDs and behavior, with narrow Vitest assertion-context exceptions. */
export function createVitestTypedContextRules(rules) {
  return {
    "unbound-method": withReportFilter(rules["unbound-method"], (context, descriptor) =>
      isVitestExpectationInput(context, descriptor.node) || isVitestMockConfiguration(context, descriptor.node)),
    "no-unsafe-assignment": withReportFilter(rules["no-unsafe-assignment"], (context, descriptor) =>
      isExpectedAsymmetricMatcher(context, descriptor)),
  };
}
