import ts from "typescript";

import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";

export function unwrap(node: ts.Expression): ts.Expression;
export function unwrap(node: ts.Node | undefined): ts.Node | undefined;
export function unwrap(node: ts.Node | undefined): ts.Node | undefined {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node))) node = node.expression;
  return node;
};
export const identifier = (node: ts.Node | undefined): string | null => node && ts.isIdentifier(node) ? node.text : null;
export const staticName = (node: ts.Node | undefined): string | null => node && ts.isPropertyAccessExpression(node) ? node.name.text :
  node && ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text : null;
export const callName = (node: ts.CallExpression): string | null => {
  const expression = unwrap(node.expression);
  return identifier(expression) ?? staticName(expression);
};
export const location = (sourceFile: ts.SourceFile, node: ts.Node): { line: number; column: number; } => {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
};
export const sourcePath = (context: SourceContext): string => context.relative(context.sourceFile.fileName);

export function visitWithin(node: ts.Node | undefined, visitor: (node: ts.Node) => void): void {
  if (!node) return;
  const visit = (child: ts.Node) => {
    visitor(child);
    if (child !== node && ts.isFunctionLike(child)) return;
    ts.forEachChild(child, visit);
  };
  visit(node);
}

export function namedDeclaration(sourceFile: ts.SourceFile, name: string): ts.FunctionDeclaration | ts.ClassDeclaration | ts.VariableDeclaration | null {
  const found: (ts.VariableDeclaration | ts.ClassDeclaration | ts.FunctionDeclaration)[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name) found.push(node);
    if (ts.isVariableDeclaration(node) && identifier(node.name) === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found.length === 1 ? found[0] : null;
}

export function functionValue(declaration: ts.FunctionDeclaration | ts.MethodDeclaration | ts.ClassDeclaration | ts.VariableDeclaration): ts.ArrowFunction | ts.MethodDeclaration | ts.FunctionDeclaration | ts.FunctionExpression | null {
  if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
  if (!ts.isVariableDeclaration(declaration) || !declaration.initializer) return null;
  const value = unwrap(declaration.initializer);
  return value && (ts.isFunctionExpression(value) || ts.isArrowFunction(value) || ts.isMethodDeclaration(value)) ? value : null;
}

export function typeContainsAbortSignal(type: ts.Type, checker: ts.TypeChecker, seen = new Set<ts.Type>()): boolean {
  if (!type || seen.has(type)) return false;
  seen.add(type);
  if (type.isUnionOrIntersection()) return type.types.some((part) => typeContainsAbortSignal(part, checker, seen));
  const names = [type.symbol?.name, type.aliasSymbol?.name, checker.typeToString(type)];
  return names.some((name) => typeof name === "string" && /\bAbortSignal\b/.test(name));
}

export function symbolUsed(node: ts.Node | undefined, symbols: ReadonlySet<ts.Symbol | undefined>, checker: ts.TypeChecker): boolean {
  let used = false;
  const visit = (child: ts.Node) => {
    if (used) return;
    if (ts.isIdentifier(child) && symbols.has(checker.getSymbolAtLocation(child))) { used = true; return; }
    ts.forEachChild(child, visit);
  };
  if (node) visit(node);
  return used;
}

export function forwardsSignalValue(node: ts.Node | undefined, symbols: ReadonlySet<ts.Symbol | undefined>, checker: ts.TypeChecker): boolean {
  node = unwrap(node);
  if (!node) return false;
  if (ts.isIdentifier(node) && symbols.has(checker.getSymbolAtLocation(node))) return true;
  return typeContainsAbortSignal(checker.getTypeAtLocation(node), checker) && symbolUsed(node, symbols, checker);
}

export function returnedExpressions(fn: ts.FunctionLikeDeclaration): ts.Expression[] {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const values: ts.Expression[] = [];
  visitWithin(fn.body, (node) => { if (ts.isReturnStatement(node) && node.expression) values.push(node.expression); });
  return values;
}
