import ts from "typescript";

import { isRuleEnabled, repositoryRelativeRulePath } from "#src/features/repository/infrastructure/adapters/out/rule-controls.js";
import { resolveLocalRunnerBindings } from "#src/features/repository/infrastructure/adapters/out/testing-system-inventory.js";
import { getRuleControl } from "#src/features/rules/domain/rule-controls.js";

const RUNNERS = {
  vitest: { modules: new Set(["vitest"]), testIds: ["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"] },
  "node-test": { modules: new Set(["node:test", "node:test/reporters"]), testIds: ["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"] },
  playwright: { modules: new Set(["@playwright/test", "playwright/test"]), testIds: ["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-018", "VITEST-019"] },
};

const ASSERTION_MODULES = {
  vitest: new Set(["vitest"]),
  "node-test": new Set(["node:assert", "node:assert/strict"]),
  playwright: new Set(["@playwright/test", "playwright/test"]),
};

const LOCATION_METHODS = new Set([
  "click", "dblclick", "dispatchEvent", "dragTo", "fill", "focus", "hover", "press",
  "selectOption", "setChecked", "setInputFiles", "tap", "type", "uncheck", "check",
  "goto", "goBack", "goForward", "reload", "waitForEvent", "waitForFunction", "waitForLoadState",
  "waitForNavigation", "waitForRequest", "waitForResponse", "waitForTimeout", "waitForURL",
]);

const EXPECT_MATCHER = /^to(?:Be|Equal|Match|Contain|Have|Throw|Satisfy|Pass|Fail|Resolve|Reject|BeDefined|BeFalsy|BeTruthy|BeNull|BeNaN|BeUndefined|BeInstanceOf|BeGreaterThan|BeLessThan|BeCloseTo|BeTypeOf|String|MatchSnapshot|MatchInlineSnapshot)/;
const PLAYWRIGHT_ASYNC_MATCHERS = new Set([
  "toBeAttached", "toBeChecked", "toBeDisabled", "toBeEditable", "toBeEmpty", "toBeEnabled",
  "toBeFocused", "toBeHidden", "toBeInViewport", "toBeVisible", "toContainText",
  "toHaveAccessibleDescription", "toHaveAccessibleName", "toHaveAttribute", "toHaveClass",
  "toHaveCount", "toHaveCSS", "toHaveId", "toHaveJSProperty", "toHaveRole", "toHaveScreenshot",
  "toHaveText", "toHaveTitle", "toHaveURL", "toHaveValue", "toHaveValues", "toMatchAriaSnapshot",
]);

function moduleName(node) {
  return ts.isStringLiteral(node) ? node.text : null;
}

function calleePath(node) {
  if (ts.isIdentifier(node)) return [node.text];
  if (ts.isPropertyAccessExpression(node)) return [...calleePath(node.expression), node.name.text];
  if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteral(node.argumentExpression)) {
    return [...calleePath(node.expression), node.argumentExpression.text];
  }
  if (ts.isCallExpression(node)) return calleePath(node.expression);
  return [];
}

function propertyName(node) {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteral(node.argumentExpression)) return node.argumentExpression.text;
  return null;
}

function bindNamedImports(sourceFile, modules) {
  const bindings = new Map();
  const namespaces = new Set();
  const moduleBindings = new Set();
  const imports = [];
  const visit = (node) => {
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
        ts.isCallExpression(node.initializer) && node.initializer.expression.kind === ts.SyntaxKind.Identifier &&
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

function isTestReference(node, binding, namespaces = binding.namespaces) {
  if (ts.isIdentifier(node)) return binding.bindings.get(node.text) === "test" || binding.bindings.get(node.text) === "it";
  if (ts.isPropertyAccessExpression(node) && ["only", "skip", "todo", "fixme", "concurrent", "fails"].includes(node.name.text)) {
    return isTestReference(node.expression, binding, namespaces);
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
      (namespaces.has(node.expression.text) || binding.moduleBindings.has(node.expression.text))) {
    return ["test", "it"].includes(node.name.text);
  }
  return false;
}

function isTestInvocation(node, binding) {
  if (!ts.isCallExpression(node)) return false;
  if (isTestReference(node.expression, binding)) return true;
  const factory = node.expression;
  return ts.isCallExpression(factory) && propertyName(factory.expression) === "each" &&
    ts.isPropertyAccessExpression(factory.expression) && isTestReference(factory.expression.expression, binding);
}

function testCallback(node) {
  if (!ts.isCallExpression(node)) return null;
  return [...node.arguments].reverse().find((arg) => ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) ?? null;
}

function nearestFunctionLike(node) {
  let current = node.parent;
  while (current && !ts.isFunctionLike(current)) current = current.parent;
  return current ?? null;
}

function bindingPatternHasName(pattern, name) {
  if (!pattern) return false;
  if (ts.isIdentifier(pattern)) return pattern.text === name;
  if (ts.isObjectBindingPattern(pattern) || ts.isArrayBindingPattern(pattern)) {
    return pattern.elements.some((element) => bindingPatternHasName(element.name, name));
  }
  return false;
}

function scopeDeclaresName(scope, name) {
  if (ts.isFunctionLike(scope) && scope.parameters.some((parameter) => bindingPatternHasName(parameter.name, name))) return true;
  if (ts.isCatchClause(scope) && scope.variableDeclaration && bindingPatternHasName(scope.variableDeclaration.name, name)) return true;
  if ((ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) &&
      scope.initializer && ts.isVariableDeclarationList(scope.initializer) &&
      scope.initializer.declarations.some((declaration) => bindingPatternHasName(declaration.name, name))) return true;
  let found = false;
  const root = ts.isFunctionLike(scope) ? scope.body : ts.isCatchClause(scope) ? scope.block : scope;
  if (!root) return false;
  const visit = (node, root = false) => {
    if (found) return;
    if (ts.isVariableDeclaration(node) && bindingPatternHasName(node.name, name)) {
      found = true;
      return;
    }
    if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) {
      if (node.name?.text === name) found = true;
      return;
    }
    if (!root && (ts.isBlock(node) || ts.isFunctionLike(node) || ts.isClassLike(node) || ts.isCatchClause(node) ||
        ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node))) return;
    ts.forEachChild(node, (child) => visit(child));
  };
  visit(root, true);
  return found;
}

function bindingShadowedAt(node, limit, name) {
  let current = node.parent;
  while (current) {
    if ((ts.isFunctionLike(current) || ts.isBlock(current) || ts.isCatchClause(current) || ts.isForStatement(current) ||
        ts.isForInStatement(current) || ts.isForOfStatement(current)) && scopeDeclaresName(current, name)) return true;
    if (current === limit) return false;
    current = current.parent;
  }
  return false;
}

function isBoundPlaywrightSkip(call, binding) {
  if (!ts.isCallExpression(call) || propertyName(call.expression) !== "skip") return false;
  const path = calleePath(call.expression);
  const [root, ...members] = path;
  const imported = binding.bindings.get(root);
  if (["test", "it"].includes(imported) && members.length === 1 && members[0] === "skip") return true;
  if (binding.moduleBindings.has(root) && members.length === 1 && members[0] === "skip") return true;
  return binding.namespaces.has(root) && members.length === 2 && members[0] === "test" && members[1] === "skip";
}

function isDynamicSkipConditionOperand(node) {
  if (!node) return false;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
    return isDynamicSkipConditionOperand(node.expression);
  }
  if ([ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.NullKeyword].includes(node.kind) ||
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isNumericLiteral(node) ||
      ts.isBigIntLiteral(node) || ts.isRegularExpressionLiteral(node)) return false;
  if (ts.isIdentifier(node)) return !["undefined", "NaN", "Infinity"].includes(node.text);
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node) || ts.isCallExpression(node)) return true;
  if (ts.isPrefixUnaryExpression(node)) return node.operator === ts.SyntaxKind.ExclamationToken && isDynamicSkipConditionOperand(node.operand);
  if (ts.isBinaryExpression(node)) return [
    ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken,
    ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken,
  ].includes(node.operatorToken.kind) &&
    (isDynamicSkipConditionOperand(node.left) || isDynamicSkipConditionOperand(node.right));
  if (ts.isConditionalExpression(node)) return isDynamicSkipConditionOperand(node.condition) ||
    isDynamicSkipConditionOperand(node.whenTrue) || isDynamicSkipConditionOperand(node.whenFalse);
  if (ts.isTypeOfExpression(node)) return isDynamicSkipConditionOperand(node.expression);
  return false;
}

function isSupportedSkipCondition(node) {
  return isDynamicSkipConditionOperand(node);
}

function isNonEmptyStaticString(node) {
  return Boolean(node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.text.trim().length > 0);
}

function isDefinitelyFalseSkipCondition(node) {
  if (!node) return false;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node)) {
    return isDefinitelyFalseSkipCondition(node.expression);
  }
  return node.kind === ts.SyntaxKind.FalseKeyword;
}

function isPlaywrightRuntimeSkipCall(call, binding, callback) {
  if (!callback || testCallback(call) || nearestFunctionLike(call) !== callback || !isBoundPlaywrightSkip(call, binding)) return false;
  const root = calleePath(call.expression)[0];
  return !bindingShadowedAt(call, callback, root);
}

function isAllowedPlaywrightSkipAnnotation(call, binding, callback) {
  if (!isPlaywrightRuntimeSkipCall(call, binding, callback)) return false;
  if (isDefinitelyFalseSkipCondition(call.arguments[0])) return true;
  return isSupportedSkipCondition(call.arguments[0]) && isNonEmptyStaticString(call.arguments[1]);
}

function testCalls(sourceFile, binding, runner) {
  const entries = [];
  const visit = (node) => {
    if (isTestInvocation(node, binding)) {
      entries.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  if (runner !== "playwright") return entries;
  const callbacks = entries.map(testCallback).filter(Boolean);
  return entries.filter((entry) => {
    if (isBoundPlaywrightSkip(entry, binding) && bindingShadowedAt(entry, nearestFunctionLike(entry), calleePath(entry.expression)[0])) return false;
    return !callbacks.some((candidate) => isPlaywrightRuntimeSkipCall(entry, binding, candidate));
  });
}

function isSuiteReference(node, binding) {
  if (ts.isIdentifier(node)) return binding.bindings.get(node.text) === "describe";
  if (ts.isPropertyAccessExpression(node) && ["only", "skip", "todo", "fixme"].includes(node.name.text)) return isSuiteReference(node.expression, binding);
  if (ts.isPropertyAccessExpression(node) && node.name.text === "describe" && ts.isIdentifier(node.expression)) {
    return ["test", "it"].includes(binding.bindings.get(node.expression.text)) || binding.namespaces.has(node.expression.text);
  }
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && binding.namespaces.has(node.expression.text)) return node.name.text === "describe";
  return false;
}

function suiteCalls(sourceFile, binding) {
  const entries = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && isSuiteReference(node.expression, binding)) entries.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return entries;
}

function objectFlag(call, key, sourceFile) {
  return call.arguments.some((argument) => ts.isObjectLiteralExpression(argument) && argument.properties.some((property) =>
    ts.isPropertyAssignment(property) && property.name.getText(sourceFile) === key && property.initializer.kind !== ts.SyntaxKind.FalseKeyword));
}

function unwrapStaticExpression(node) {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node))) {
    node = node.expression;
  }
  return node;
}

function staticPrimitive(node, resolveIdentifier) {
  node = unwrapStaticExpression(node);
  if (!node) return { known: false };
  if (node.kind === ts.SyntaxKind.TrueKeyword) return { known: true, value: true };
  if (node.kind === ts.SyntaxKind.FalseKeyword) return { known: true, value: false };
  if (node.kind === ts.SyntaxKind.NullKeyword) return { known: true, value: null };
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return { known: true, value: node.text };
  if (ts.isNumericLiteral(node)) return { known: true, value: Number(node.text) };
  if (ts.isBigIntLiteral(node)) {
    try { return { known: true, value: BigInt(node.text.replace(/n$/u, "")) }; } catch { return { known: false }; }
  }
  if (ts.isIdentifier(node) && resolveIdentifier) return resolveIdentifier(node);
  if (ts.isPrefixUnaryExpression(node)) {
    const operand = staticPrimitive(node.operand, resolveIdentifier);
    if (!operand.known) return operand;
    if (node.operator === ts.SyntaxKind.ExclamationToken) return { known: true, value: !operand.value };
    if (node.operator === ts.SyntaxKind.PlusToken && typeof operand.value !== "bigint") return { known: true, value: +operand.value };
    if (node.operator === ts.SyntaxKind.MinusToken) return { known: true, value: -operand.value };
    return { known: false };
  }
  if (ts.isConditionalExpression(node)) {
    const condition = staticPrimitive(node.condition, resolveIdentifier);
    return condition.known ? staticPrimitive(condition.value ? node.whenTrue : node.whenFalse, resolveIdentifier) : { known: false };
  }
  if (!ts.isBinaryExpression(node)) return { known: false };
  const left = staticPrimitive(node.left, resolveIdentifier);
  if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && left.known && !left.value) return left;
  if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken && left.known && left.value) return left;
  if (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && left.known && left.value != null) return left;
  const right = staticPrimitive(node.right, resolveIdentifier);
  if (!left.known || !right.known) return { known: false };
  switch (node.operatorToken.kind) {
    case ts.SyntaxKind.AmpersandAmpersandToken: return { known: true, value: left.value && right.value };
    case ts.SyntaxKind.BarBarToken: return { known: true, value: left.value || right.value };
    case ts.SyntaxKind.QuestionQuestionToken: return { known: true, value: left.value ?? right.value };
    case ts.SyntaxKind.EqualsEqualsEqualsToken: return { known: true, value: left.value === right.value };
    case ts.SyntaxKind.ExclamationEqualsEqualsToken: return { known: true, value: left.value !== right.value };
    case ts.SyntaxKind.GreaterThanToken: return { known: true, value: left.value > right.value };
    case ts.SyntaxKind.GreaterThanEqualsToken: return { known: true, value: left.value >= right.value };
    case ts.SyntaxKind.LessThanToken: return { known: true, value: left.value < right.value };
    case ts.SyntaxKind.LessThanEqualsToken: return { known: true, value: left.value <= right.value };
    default: return { known: false };
  }
}

function staticObjectKey(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (!ts.isComputedPropertyName(name)) return null;
  const expression = unwrapStaticExpression(name.expression);
  return ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression) ? expression.text : null;
}

function nodeTestOptionsArgument(call) {
  const first = unwrapStaticExpression(call.arguments[0]);
  const second = unwrapStaticExpression(call.arguments[1]);
  if (first && ts.isObjectLiteralExpression(first)) return first;
  if (second && ts.isObjectLiteralExpression(second) && first && !ts.isArrowFunction(first) && !ts.isFunctionExpression(first)) return second;
  return null;
}

function nodeTestFlag(call, flag) {
  const options = nodeTestOptionsArgument(call);
  if (!options) return { present: false, known: false };
  let value = { present: false, known: true, value: false };
  for (const property of options.properties) {
    if (ts.isSpreadAssignment(property)) {
      value = { present: true, known: false };
      continue;
    }
    const key = staticObjectKey(property.name);
    if (key === flag) {
      const resolved = ts.isPropertyAssignment(property) ? staticPrimitive(property.initializer) : { known: false };
      value = { present: true, ...resolved };
    } else if (key === null && ts.isComputedPropertyName(property.name)) {
      value = { present: true, known: false };
    }
  }
  return value;
}

function nodeTestFlagIsActiveOrUnknown(call, flag) {
  const value = nodeTestFlag(call, flag);
  return value.present && (!value.known || typeof value.value === "string" || Boolean(value.value));
}

function hasDefiniteNodeTestFlag(call, flag) {
  const value = nodeTestFlag(call, flag);
  return value.known && value.present && (typeof value.value === "string" || Boolean(value.value));
}

function hasDefiniteNodeTestSkip(call) {
  return hasDefiniteNodeTestFlag(call, "skip");
}

function objectParameterNames(fn, runner) {
  const names = new Set();
  for (const [index, parameter] of fn.parameters.entries()) {
    if (ts.isObjectBindingPattern(parameter.name)) for (const element of parameter.name.elements) {
      const original = element.propertyName?.text ?? element.name.text;
      if (["page", "context", "browser", "request"].includes(original)) names.add(element.name.text);
    }
    if (runner === "node-test" && index === 0 && ts.isIdentifier(parameter.name)) names.add(parameter.name.text);
  }
  return names;
}

function registrationRow(pattern, entry) {
  if (ts.isIdentifier(pattern)) {
    const value = staticPrimitive(entry);
    return value.known ? new Map([[pattern.text, value]]) : null;
  }
  const object = unwrapStaticExpression(entry);
  if (!ts.isObjectBindingPattern(pattern) || !ts.isObjectLiteralExpression(object)) return null;
  const properties = new Map();
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property) || ts.isComputedPropertyName(property.name)) return null;
    const key = staticObjectKey(property.name);
    if (key === null || key === "__proto__") return null;
    properties.set(key, staticPrimitive(property.initializer));
  }
  const bindings = new Map();
  for (const binding of pattern.elements) {
    if (binding.dotDotDotToken || binding.initializer || !ts.isIdentifier(binding.name) ||
        binding.propertyName && ts.isComputedPropertyName(binding.propertyName)) return null;
    const value = properties.get(staticObjectKey(binding.propertyName ?? binding.name));
    if (!value?.known) return null;
    bindings.set(binding.name.text, value);
  }
  return bindings;
}

function playwrightRegistrationVariants(test) {
  const statement = test.parent;
  if (!ts.isExpressionStatement(statement)) return null;
  const body = statement.parent;
  const loop = ts.isBlock(body) ? body.parent : body;
  if (!ts.isForOfStatement(loop) || loop.awaitModifier ||
      loop.statement !== (ts.isBlock(body) ? body : statement) ||
      !ts.isVariableDeclarationList(loop.initializer) ||
      !(loop.initializer.flags & ts.NodeFlags.Const) || loop.initializer.declarations.length !== 1) return null;
  const array = unwrapStaticExpression(loop.expression);
  if (!ts.isArrayLiteralExpression(array) || !array.elements.length) return null;
  const variants = array.elements.map((entry) => registrationRow(loop.initializer.declarations[0].name, entry));
  return variants.every(Boolean) ? { loop, variants } : null;
}

function registrationCondition(expression, { loop }, bindings) {
  let usesVariant = false;
  const resolveIdentifier = (node) => {
    for (let scope = node.parent; scope !== loop; scope = scope.parent) {
      if (ts.isBlock(scope)) {
        const declaration = scope.statements.flatMap((statement) =>
          ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const)
            ? [...statement.declarationList.declarations] : []).find((entry) =>
          ts.isIdentifier(entry.name) && entry.name.text === node.text);
        if (declaration?.initializer && declaration.end < node.getStart()) {
          return staticPrimitive(declaration.initializer, resolveIdentifier);
        }
      }
      if ((ts.isBlock(scope) || ts.isFunctionLike(scope) || ts.isCatchClause(scope) ||
          ts.isForStatement(scope) || ts.isForInStatement(scope) || ts.isForOfStatement(scope)) &&
          scopeDeclaresName(scope, node.text)) return { known: false };
    }
    const value = bindings.get(node.text);
    usesVariant ||= Boolean(value);
    return value ?? { known: false };
  };
  const result = staticPrimitive(expression, resolveIdentifier);
  return usesVariant && result.known ? Boolean(result.value) : null;
}

function assertionBranches(node, callback, registration) {
  let conditional = false;
  const excluded = new Set();
  for (let child = node; child.parent !== callback; child = child.parent) {
    const branch = child.parent;
    if (ts.isCaseClause(branch)) conditional = true;
    if (!ts.isIfStatement(branch) && !ts.isConditionalExpression(branch)) continue;
    const predicate = ts.isIfStatement(branch) ? branch.expression : branch.condition;
    if (!registration || predicate === child) {
      conditional = true;
      continue;
    }
    const expected = child === (ts.isIfStatement(branch) ? branch.thenStatement : branch.whenTrue);
    const decisions = registration.variants.map((bindings) => registrationCondition(predicate, registration, bindings));
    if (decisions.includes(null)) conditional = true;
    decisions.forEach((value, index) => {
      if (value !== null && value !== expected) excluded.add(index);
    });
  }
  return { conditional, excluded };
}

function containingBlock(node, callback) {
  for (let current = node; current && current !== callback; current = current.parent) {
    if (ts.isBlock(current)) return current;
  }
  return callback;
}

function isPromiseCombinator(node, child) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression) ||
      !ts.isIdentifier(node.expression.expression) || node.expression.expression.text !== "Promise" ||
      !["all", "allSettled", "any", "race"].includes(node.expression.name.text)) return false;
  return node.arguments.some((argument) => argument === child || argument.getStart() <= child.getStart() && child.getEnd() <= argument.getEnd());
}

function deferredPromiseBindings(callback, isBrowserOperation) {
  const candidates = new Map();
  const observed = new Set();
  const key = (name, scope) => `${scope.getStart()}:${name}`;
  const visit = (node) => {
    if (node !== callback && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) return;
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer &&
        ts.isCallExpression(node.initializer) && isBrowserOperation(node.initializer)) {
      const scope = containingBlock(node, callback);
      candidates.set(key(node.name.text, scope), { name: node.name.text, scope });
    }
    if (ts.isAwaitExpression(node) && ts.isIdentifier(node.expression) ||
        ts.isReturnStatement(node) && node.expression && ts.isIdentifier(node.expression)) {
      const reference = ts.isAwaitExpression(node) ? node.expression : node.expression;
      observed.add(key(reference.text, containingBlock(node, callback)));
    }
    if (ts.isAwaitExpression(node) && node.expression && ts.isCallExpression(node.expression) && isPromiseCombinator(node.expression, node.expression.arguments[0])) {
      const combinator = node.expression;
      const inspect = (child) => {
        if (ts.isIdentifier(child)) observed.add(key(child.text, containingBlock(node, callback)));
        ts.forEachChild(child, inspect);
      };
      for (const argument of combinator.arguments) inspect(argument);
    }
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
  return new Set([...candidates].filter(([binding]) => observed.has(binding)).map(([, entry]) => entry.name));
}

function handlerAlwaysRejects(handler) {
  if (!handler) return false;
  const body = ts.isArrowFunction(handler) || ts.isFunctionExpression(handler) ? handler.body : null;
  if (!body) return false;
  if (ts.isBlock(body)) {
    const statements = body.statements;
    return Boolean(statements.at(-1) && ts.isThrowStatement(statements.at(-1)) &&
      statements.slice(0, -1).every((statement) => ts.isVariableStatement(statement)));
  }
  return false;
}

function promiseHandlerPreservesRejection(call, method) {
  // The outer chain must still reject when the async assertion fails.
  if (method === "finally") return true;
  if (method === "catch") return call.arguments.length === 0 || handlerAlwaysRejects(call.arguments[0]);
  if (method === "then") return call.arguments.length < 2 || handlerAlwaysRejects(call.arguments[1]);
  return false;
}

function hasObservedPromise(call, callback, deferredBindings = new Set(), observesReturn = true) {
  let current = call;
  while (current && current !== callback) {
    const parent = current.parent;
    if (ts.isAwaitExpression(parent)) return true;
    if (ts.isReturnStatement(parent) || ts.isArrowFunction(parent) && parent.body === current) return observesReturn;
    if (ts.isVariableDeclaration(parent) && parent.initializer === current && ts.isIdentifier(parent.name)) {
      return deferredBindings.has(parent.name.text);
    }
    if (ts.isExpressionStatement(parent) || ts.isBlock(parent)) return false;
    if (ts.isCallExpression(parent) && current !== call) {
      const method = ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text;
      const chainedPromise = ts.isPropertyAccessExpression(parent.expression) && parent.expression === current &&
        ["catch", "finally", "then"].includes(method) && promiseHandlerPreservesRejection(parent, method);
      if (chainedPromise || isPromiseCombinator(parent, current)) {
        current = parent;
        continue;
      }
      return false;
    }
    current = parent;
  }
  return false;
}

function mayExitCallback(node) {
  if (ts.isFunctionLike(node)) return false;
  if (ts.isReturnStatement(node) || ts.isThrowStatement(node)) return true;
  return ts.forEachChild(node, (child) => mayExitCallback(child) || undefined) === true;
}

function observedIdentifier(statement) {
  let expression = ts.isReturnStatement(statement) || ts.isExpressionStatement(statement) ? statement.expression : undefined;
  while (expression && ts.isParenthesizedExpression(expression)) expression = expression.expression;
  if (expression && ts.isAwaitExpression(expression)) {
    expression = expression.expression;
    while (ts.isParenthesizedExpression(expression)) expression = expression.expression;
  } else if (!ts.isReturnStatement(statement)) {
    return undefined;
  }
  return expression && ts.isIdentifier(expression) ? expression.text : undefined;
}

function hasObservedStoredNodeAssertion(call, callback) {
  let initializer = call;
  while (ts.isParenthesizedExpression(initializer.parent)) initializer = initializer.parent;
  const declaration = initializer.parent;
  if (!ts.isVariableDeclaration(declaration) || declaration.initializer !== initializer || !ts.isIdentifier(declaration.name)) return false;
  const list = declaration.parent;
  const statement = list.parent;
  if (!ts.isVariableDeclarationList(list) || !(list.flags & ts.NodeFlags.Const) ||
      !ts.isVariableStatement(statement) || statement.parent !== callback.body) return false;

  // Direct siblings share the const binding and run in order unless an intervening statement exits the callback.
  const statements = callback.body.statements;
  for (const next of statements.slice(statements.indexOf(statement) + 1)) {
    if (observedIdentifier(next) === declaration.name.text) return true;
    if (mayExitCallback(next)) return false;
  }
  return false;
}

function callbackOfTest(node, runner) {
  const callback = testCallback(node);
  if (callback) return callback;
  return runner === "node-test" ? null : null;
}

function localAssertionHelpers(sourceFile) {
  const declarations = new Map();
  const helpers = new Map();
  const add = (name, declaration) => {
    if (declarations.has(name)) declarations.set(name, null);
    else declarations.set(name, declaration);
  };
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      add(statement.name.text, { fn: statement, alias: null });
    } else if (ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
        if (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer)) {
          add(declaration.name.text, { fn: declaration.initializer, alias: null });
        } else if (ts.isIdentifier(declaration.initializer)) {
          add(declaration.name.text, { fn: null, alias: declaration.initializer.text });
        }
      }
    }
  }

  const writtenAtModuleScope = new Set();
  const collectModuleWrites = (node, root = false) => {
    if (!root && ts.isFunctionLike(node)) return;
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ||
        (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && ts.isIdentifier(node.operand) &&
        [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) {
      writtenAtModuleScope.add(ts.isBinaryExpression(node) ? node.left.text : node.operand.text);
    }
    ts.forEachChild(node, (child) => collectModuleWrites(child));
  };
  collectModuleWrites(sourceFile, true);
  const resolve = (name, seen = new Set()) => {
    if (seen.has(name)) return null;
    const declaration = declarations.get(name);
    if (!declaration || writtenAtModuleScope.has(name)) return null;
    if (declaration.fn) return declaration.fn;
    return resolve(declaration.alias, new Set(seen).add(name));
  };
  for (const [name, declaration] of declarations) {
    helpers.set(name, declaration ? resolve(name) : null);
  }
  return helpers;
}

function bindingIsWritten(scope, name) {
  let written = false;
  const root = ts.isFunctionLike(scope) ? scope.body : scope;
  if (!root) return false;
  const visit = (node) => {
    if (written) return;
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left) && node.left.text === name &&
        node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment ||
        (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && ts.isIdentifier(node.operand) &&
        node.operand.text === name && [ts.SyntaxKind.PlusPlusToken, ts.SyntaxKind.MinusMinusToken].includes(node.operator)) {
      written = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  return written;
}

function bindingShadowedInFunction(node, fn, name) {
  return bindingShadowedAt(node, null, name) || bindingIsWritten(fn, name);
}

function nodeTestContextName(callback) {
  const parameter = callback?.parameters?.[0]?.name;
  return parameter && ts.isIdentifier(parameter) ? parameter.text : null;
}

function isBoundNodeTestContextCall(node, callback, method) {
  const path = calleePath(node.expression);
  const name = nodeTestContextName(callback);
  return name !== null && path.length === 3 && path[0] === name && path[1] === "assert" &&
    ASSERTION_METHODS.has(path[2]) && !(ts.isBlock(callback.body) && bindingShadowedAt(node, callback.body, name)) &&
    !bindingIsWritten(callback, name) &&
    method === path[2];
}

function isNodeTestSubtestCall(node, callback) {
  const path = calleePath(node.expression);
  const name = nodeTestContextName(callback);
  return name !== null && path.length === 2 && path[0] === name && path[1] === "test" &&
    ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) &&
    !(ts.isBlock(callback.body) && bindingShadowedAt(node, callback.body, name)) && !bindingIsWritten(callback, name);
}

function helperArguments(helper, call, owner, callbackBindings) {
  const bindings = new Map();
  helper.parameters.forEach((parameter, index) => {
    if (!ts.isIdentifier(parameter.name)) return;
    const argument = call.arguments[index];
    if (!argument) return;
    if (ts.isArrowFunction(argument) || ts.isFunctionExpression(argument)) {
      bindings.set(parameter.name.text, { target: argument, name: parameter.name.text });
    } else if (ts.isIdentifier(argument) && callbackBindings.has(argument.text) &&
        !bindingShadowedAt(argument, owner.body, argument.text) && !bindingIsWritten(owner, argument.text)) {
      bindings.set(parameter.name.text, { ...callbackBindings.get(argument.text), name: parameter.name.text });
    }
  });
  return bindings;
}

function isAsyncFunction(fn) {
  return Boolean(fn?.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword));
}

function executesUnconditionally(node, boundary) {
  for (let current = node; current && current !== boundary; current = current.parent) {
    const parent = current.parent;
    if (ts.isIfStatement(parent) && (parent.thenStatement === current || parent.elseStatement === current) ||
        ts.isConditionalExpression(parent) && (parent.whenTrue === current || parent.whenFalse === current) ||
        ts.isCaseClause(parent) || ts.isCatchClause(parent) || ts.isForStatement(parent) || ts.isForInStatement(parent) ||
        ts.isForOfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent) ||
        ts.isBinaryExpression(parent) && parent.right === current &&
          [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(parent.operatorToken.kind)) return false;
    if (ts.isBlock(parent)) {
      const index = parent.statements.findIndex((statement) => statement === current ||
        statement.getStart() <= current.getStart() && current.getEnd() <= statement.getEnd());
      if (parent.statements.slice(0, index).some(mayExitCallback)) return false;
    }
  }
  return true;
}

function helperHasAssertion(fn, helpers, assertBinding, {
  seen = new Set(), callbackBindings = new Map(), contextFunction = null, observesReturn = false,
} = {}) {
  if (!fn.body || fn.asteriskToken) return false;
  const visit = (node) => {
    if (ts.isFunctionLike(node)) return false;
    if (ts.isCallExpression(node)) {
      if (!executesUnconditionally(node, fn)) return false;
      const path = calleePath(node.expression);
      const root = path[0];
      const imported = assertBinding.bindings.get(root);
      const importedAssert = assertBinding.moduleBindings.has(root) || assertBinding.namespaces.has(root);
      const observed = hasObservedPromise(node, fn, undefined, observesReturn);
      const assertionName = imported ?? path.at(-1);
      const knownMethod = ASSERTION_METHODS.has(assertionName);
      const importedAssertion = importedAssert && (knownMethod && path.length > 1 || assertBinding.moduleBindings.has(root) && path.length === 1);
      const namedAssertion = ASSERTION_METHODS.has(imported);
      const contextAssertion = fn === contextFunction && isBoundNodeTestContextCall(node, fn, path.at(-1));
      const activeImport = (importedAssertion || namedAssertion) && !bindingShadowedAt(node, null, root) && !bindingIsWritten(fn, root);
      if ((contextAssertion || activeImport) && (!["rejects", "doesNotReject"].includes(assertionName) || observed)) return true;

      if (fn === contextFunction && observed && isNodeTestSubtestCall(node, fn) &&
          !nodeTestFlagIsActiveOrUnknown(node, "skip") && !nodeTestFlagIsActiveOrUnknown(node, "todo")) {
        const subtest = testCallback(node);
        if (subtest && helperHasAssertion(subtest, helpers, assertBinding, { seen, contextFunction: subtest, observesReturn: true })) return true;
      }

      if (ts.isIdentifier(node.expression) && callbackBindings.has(node.expression.text)) {
        const callback = callbackBindings.get(node.expression.text);
        if (!bindingShadowedAt(node, fn.body, callback.name) && !bindingIsWritten(fn, callback.name) &&
            (!isAsyncFunction(callback.target) || observed)) {
          if (helperHasAssertion(callback.target, helpers, assertBinding, { seen, observesReturn: observed })) return true;
        }
      }

      const helper = ts.isIdentifier(node.expression) && helpers.get(root);
      if (helper && !seen.has(root) && !bindingShadowedInFunction(node, fn, root) && (!isAsyncFunction(helper) || observed) &&
          helperHasAssertion(helper, helpers, assertBinding, { seen: new Set(seen).add(root),
            callbackBindings: helperArguments(helper, node, fn, callbackBindings), observesReturn: observed })) {
        return true;
      }
    }
    let found = false;
    ts.forEachChild(node, (child) => { if (!found && visit(child)) found = true; });
    return found;
  };
  return visit(fn.body);
}

function assertCalls(sourceFile, runner, testBinding, assertBinding) {
  const found = [];
  const tests = testCalls(sourceFile, testBinding, runner);
  const helpers = runner === "node-test" ? localAssertionHelpers(sourceFile) : new Map();
  for (const suite of suiteCalls(sourceFile, testBinding)) {
    const modifier = propertyName(suite.expression);
    if (modifier === "only" || objectFlag(suite, "only", sourceFile)) found.push({ ruleId: "VITEST-005", node: suite, kind: "focused-suite" });
    const declaredSkip = runner === "node-test" ? hasDefiniteNodeTestSkip(suite) : objectFlag(suite, "skip", sourceFile);
    if (["skip", "todo", "fixme"].includes(modifier) || declaredSkip || objectFlag(suite, "todo", sourceFile)) {
      found.push({ ruleId: "VITEST-019", node: suite, kind: "disabled-suite" });
    }
  }
  for (const test of tests) {
    const callback = callbackOfTest(test, runner);
    if (!callback) {
      found.push({ ruleId: "VITEST-018", node: test, callback: null, kind: "missing-test-callback" });
      if (propertyName(test.expression) === "skip" || propertyName(test.expression) === "todo" || propertyName(test.expression) === "fixme") {
        found.push({ ruleId: "VITEST-019", node: test, callback: null, kind: "disabled-test" });
      }
      continue;
    }
    const contextNames = objectParameterNames(callback, runner);
    const rootNames = new Set();
    const visitBindings = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer)) {
        const path = calleePath(node.initializer.expression);
        if (contextNames.has(path[0]) || [...rootNames].includes(path[0])) rootNames.add(node.name.text);
      }
      ts.forEachChild(node, visitBindings);
    };
    visitBindings(callback.body);
    const isBrowserOperation = (call) => {
      const path = calleePath(call.expression);
      return LOCATION_METHODS.has(path.at(-1)) && (contextNames.has(path[0]) || rootNames.has(path[0]));
    };
    const deferredBindings = deferredPromiseBindings(callback, isBrowserOperation);
    const registration = runner === "playwright" ? playwrightRegistrationVariants(test) : null;
    const variantsWithAssertions = new Set();
    const visit = (node) => {
      if (node !== callback && (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node))) return;
      if (ts.isCallExpression(node)) {
        const path = calleePath(node.expression);
        const root = path[0];
        const imported = assertBinding.bindings.get(root);
        const callbackAssert = runner === "node-test" && nodeTestContextName(callback) === root && path[1] === "assert" &&
          !(ts.isBlock(callback.body) && bindingShadowedAt(node, callback.body, root)) && !bindingIsWritten(callback, root);
        const importedAssert = assertBinding.moduleBindings.has(root) || assertBinding.namespaces.has(root);
        const expectBinding = imported === "expect" || assertBinding.namespaces.has(root) && path[1] === "expect";
        const isVitestExpect = runner === "vitest" && expectBinding;
        const isPlaywrightExpect = runner === "playwright" && expectBinding;
        const isAssertCall = runner === "node-test" && (callbackAssert || importedAssert && path.length > 1 ||
          assertBinding.moduleBindings.has(root) && path.length === 1) ||
          runner === "node-test" && ASSERTION_METHODS.has(imported);
        const matcher = (isVitestExpect || isPlaywrightExpect) && EXPECT_MATCHER.test(path.at(-1) ?? "");
        const nodeAssertion = isAssertCall && !["test", "todo", "skip", "describe", "it"].includes(path.at(-1));
        if (matcher || nodeAssertion) {
          const { conditional, excluded } = assertionBranches(node, callback, registration);
          const variantCount = registration?.variants.length ?? 1;
          for (let index = 0; index < variantCount; index += 1) {
            if (!excluded.has(index)) variantsWithAssertions.add(index);
          }
          if (conditional) found.push({ ruleId: "VITEST-003", node, callback, kind: "conditional-assertion" });
          const asyncPlaywrightAssertion = isPlaywrightExpect &&
            (PLAYWRIGHT_ASYNC_MATCHERS.has(path.at(-1)) || path.some((part) => ["poll", "resolves", "rejects"].includes(part)));
          const asyncNodeAssertion = runner === "node-test" && ["rejects", "doesNotReject"].includes(path.at(-1));
          if ((asyncPlaywrightAssertion || asyncNodeAssertion) && !hasObservedPromise(node, callback) &&
              !(asyncNodeAssertion && hasObservedStoredNodeAssertion(node, callback))) {
            found.push({ ruleId: "TEST-035", node, callback, kind: "unawaited-assertion" });
          }
        }
        const runnerSkip = ["skip", "todo", "fixme"].includes(path[1]) &&
          (["test", "it"].includes(testBinding.bindings.get(root)) || testBinding.namespaces.has(root) || testBinding.moduleBindings.has(root)) ||
          contextNames.has(root) && runner === "node-test" && ["skip", "todo"].includes(path[1]);
        const playwrightRuntimeSkip = runner === "playwright" && isPlaywrightRuntimeSkipCall(node, testBinding, callback);
        const shadowedPlaywrightSkip = runner === "playwright" && isBoundPlaywrightSkip(node, testBinding) &&
          bindingShadowedAt(node, callback, root);
        if (playwrightRuntimeSkip && !isAllowedPlaywrightSkipAnnotation(node, testBinding, callback)) {
          found.push({ ruleId: "VITEST-019", node, callback, kind: "runtime-skip" });
        } else if (!playwrightRuntimeSkip && !shadowedPlaywrightSkip && runnerSkip && node !== test && !tests.includes(node)) {
          found.push({ ruleId: "VITEST-019", node, callback, kind: "runtime-skip" });
        }
        if (runner === "playwright" && LOCATION_METHODS.has(path.at(-1)) && (contextNames.has(root) || rootNames.has(root)) &&
            !hasObservedPromise(node, callback, deferredBindings)) {
          found.push({ ruleId: "TEST-036", node, callback, kind: "unawaited-browser-operation" });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(callback.body);
    if (variantsWithAssertions.size < (registration?.variants.length ?? 1) && (runner !== "node-test" ||
        !helperHasAssertion(callback, helpers, assertBinding, { contextFunction: callback, observesReturn: true }))) {
      found.push({ ruleId: "VITEST-001", node: test, callback, kind: "missing-assertion" });
    }
    const suffix = propertyName(test.expression);
    if (suffix === "only" || objectFlag(test, "only", sourceFile)) {
      found.push({ ruleId: "VITEST-005", node: test, callback, kind: "focused-test" });
    }
    if (["skip", "todo", "fixme"].includes(suffix)) found.push({ ruleId: "VITEST-019", node: test, callback, kind: "disabled-test" });
    const declaredSkip = runner === "node-test" ? hasDefiniteNodeTestSkip(test) : objectFlag(test, "skip", sourceFile);
    if (declaredSkip || objectFlag(test, "todo", sourceFile)) {
      found.push({ ruleId: "VITEST-019", node: test, callback, kind: "pending-test" });
    }
  }
  return { tests, findings: found };
}

const ASSERTION_METHODS = new Set([
  "ok", "equal", "notEqual", "strictEqual", "notStrictEqual", "deepEqual", "notDeepEqual",
  "deepStrictEqual", "notDeepStrictEqual", "match", "doesNotMatch", "throws", "doesNotThrow",
  "partialDeepStrictEqual", "snapshot", "rejects", "doesNotReject", "ifError", "fail", "assert",
]);

function locationOf(sourceFile, node) {
  const start = typeof node?.getStart === "function" ? node.getStart(sourceFile) : node?.start ?? 0;
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(start);
  return { line: line + 1, column: character + 1 };
}

/**
 * Recognize a bounded set of official runner APIs for managed test files.
 * Unknown wrappers and parser errors stay visible as capability limitations.
 */
export function analyzeTestQuality({ source, file = "<input>", runner, globals = false, root = process.cwd(), ruleControls = {},
  controlPath = file, runnerModuleCache } = {}) {
  if (typeof source !== "string" || !Object.hasOwn(RUNNERS, runner)) throw new TypeError("source and a supported test runner are required.");
  const scriptKind = /\.tsx$/i.test(file) ? ts.ScriptKind.TSX : /\.jsx$/i.test(file) ? ts.ScriptKind.JSX : /\.(?:c|m)?ts$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind);
  const parseErrors = sourceFile.parseDiagnostics;
  if (parseErrors.length) return { diagnostics: [], tests: { staticallyRecognized: 0 }, capabilities: { status: "error", observed: [], limitations: ["parser-error"] }, errors: parseErrors.map((entry) => ({ message: ts.flattenDiagnosticMessageText(entry.messageText, "\n"), ...locationOf(sourceFile, entry) })) };
  const testBinding = bindNamedImports(sourceFile, RUNNERS[runner].modules);
  const assertBinding = bindNamedImports(sourceFile, ASSERTION_MODULES[runner]);
  if (runner === "playwright") {
    for (const [name, provenance] of resolveLocalRunnerBindings(sourceFile, { root, filename: file, moduleCache: runnerModuleCache })) {
      if (provenance.runner !== runner) continue;
      testBinding.bindings.set(name, provenance.importedName);
      assertBinding.bindings.set(name, provenance.importedName);
    }
  }
  if (runner === "vitest" && globals) {
    for (const name of ["test", "it", "describe"]) testBinding.bindings.set(name, name);
    assertBinding.bindings.set("expect", "expect");
  }
  const { tests, findings } = assertCalls(sourceFile, runner, testBinding, assertBinding);
  const repoFile = repositoryRelativeRulePath(file, root);
  const diagnostics = [];
  for (const finding of findings) {
    if (!isRuleEnabled(ruleControls, finding.ruleId, controlPath, { root })) continue;
    const control = getRuleControl(ruleControls, finding.ruleId);
    const defaults = { "VITEST-018": "warning", "VITEST-019": "warning" };
    diagnostics.push({ ruleId: finding.ruleId, severity: control.severity ?? defaults[finding.ruleId] ?? "error", message: messageFor(finding),
      location: { file: repoFile, ...locationOf(sourceFile, finding.node) },
      evidence: { runner, kind: finding.kind, recognizedApi: finding.kind.includes("assertion") ? "assertion" : "test-declaration" } });
  }
  const wrapperLimitation = runner === "node-test" ? "arbitrary-assertion-wrappers-not-followed" : "custom-assertion-wrappers-not-followed";
  const limitations = tests.length === 0 ? ["no-recognized-test-declaration"] : [wrapperLimitation, "dynamic-test-generation-may-be-incomplete"];
  const observed = tests.length ? ["static-test-declarations", "static-assertion-patterns", "static-async-operations"] : [];
  return {
    diagnostics,
    tests: { staticallyRecognized: tests.length },
    capabilities: { status: limitations.length ? "partial" : "observed", observed, limitations },
    errors: [],
  };
}

function messageFor(finding) {
  const messages = {
    "conditional-assertion": "Keep the assertion outside conditional test control flow so the expected behavior is always checked.",
    "missing-assertion": "Assert the behavior under test directly or through a helper that the test calls and observes.",
    "missing-test-callback": "Provide a test callback that exercises and checks the behavior under test.",
    "focused-test": "Remove `.only` so the complete configured test suite runs.",
    "focused-suite": "Remove `.only` so the complete configured test suite runs.",
    "disabled-test": "Restore this test or remove the runner directive that skips it.",
    "disabled-suite": "Restore this suite or remove the runner directive that skips it.",
    "pending-test": "Restore this test or remove the pending marker.",
    "runtime-skip": "Restore execution or use a supported conditional runtime annotation.",
    "unawaited-assertion": "Await the assertion or return it from the test callback so the runner observes its result.",
    "unawaited-browser-operation": "Await the browser operation or return it from the test callback before asserting the outcome.",
  };
  return messages[finding.kind];
}
