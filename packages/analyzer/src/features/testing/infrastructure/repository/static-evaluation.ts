import ts from "typescript";

import type { StaticValue } from "#src/features/testing/infrastructure/repository/static-evaluation.types.js";

export function unwrapStaticExpression(node: ts.Expression): ts.Expression {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isNonNullExpression(node))) {
    node = node.expression;
  }
  return node;
}

type StaticPrimitive = string | number | boolean | bigint | null;
function evaluateStaticBinary(operator: ts.SyntaxKind, left: StaticPrimitive, right: StaticPrimitive): StaticValue {
  switch (operator) {
    case ts.SyntaxKind.AmpersandAmpersandToken: return { known: true, value: (left && right) };
    case ts.SyntaxKind.BarBarToken: return { known: true, value: (left || right) };
    case ts.SyntaxKind.QuestionQuestionToken: return { known: true, value: (left ?? right) };
    case ts.SyntaxKind.EqualsEqualsEqualsToken: return { known: true, value: left === right };
    case ts.SyntaxKind.ExclamationEqualsEqualsToken: return { known: true, value: left !== right };
    case ts.SyntaxKind.GreaterThanToken: return { known: true, value: (left ?? 0) > (right ?? 0) };
    case ts.SyntaxKind.GreaterThanEqualsToken: return { known: true, value: (left ?? 0) >= (right ?? 0) };
    case ts.SyntaxKind.LessThanToken: return { known: true, value: (left ?? 0) < (right ?? 0) };
    case ts.SyntaxKind.LessThanEqualsToken: return { known: true, value: (left ?? 0) <= (right ?? 0) };
    default: return { known: false };
  }
}

export function staticPrimitive(node: ts.Expression, resolveIdentifier?: (node: ts.Identifier) => StaticValue): StaticValue {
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
    if (node.operator === ts.SyntaxKind.PlusToken && typeof operand.value !== "bigint") return { known: true, value: +(operand.value ?? 0) };
    if (node.operator === ts.SyntaxKind.MinusToken) return { known: true, value: typeof operand.value === "bigint" ? -operand.value : -Number(operand.value) };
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
  return evaluateStaticBinary(node.operatorToken.kind, left.value, right.value);
}

export function staticObjectKey(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) || ts.isNumericLiteral(name)) {
    return name.text;
  }
  if (!ts.isComputedPropertyName(name)) return null;
  const expression = unwrapStaticExpression(name.expression);
  return ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression) ? expression.text : null;
}
