import ts from "typescript";

export const unwrap = (node) => {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node))) node = node.expression;
  return node;
};
export const identifier = (node) => node && ts.isIdentifier(node) ? node.text : null;
export const staticName = (node) => node && ts.isPropertyAccessExpression(node) ? node.name.text :
  node && ts.isElementAccessExpression(node) && node.argumentExpression && ts.isStringLiteralLike(node.argumentExpression)
    ? node.argumentExpression.text : null;
export const callName = (node) => {
  const expression = unwrap(node.expression);
  return identifier(expression) ?? staticName(expression);
};
export const location = (sourceFile, node) => {
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
};
export const sourcePath = (context) => context.relative(context.sourceFile.fileName);

export function visitWithin(node, visitor) {
  if (!node) return;
  const visit = (child) => {
    visitor(child);
    if (child !== node && ts.isFunctionLike(child)) return;
    ts.forEachChild(child, visit);
  };
  visit(node);
}

export function namedDeclaration(sourceFile, name) {
  const found = [];
  const visit = (node) => {
    if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === name) found.push(node);
    if (ts.isVariableDeclaration(node) && identifier(node.name) === name) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found.length === 1 ? found[0] : null;
}

export function functionValue(declaration) {
  if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
  const value = unwrap(declaration.initializer);
  return value && (ts.isFunctionExpression(value) || ts.isArrowFunction(value) || ts.isMethodDeclaration(value)) ? value : null;
}

export function typeContainsAbortSignal(type, checker, seen = new Set()) {
  if (!type || seen.has(type)) return false;
  seen.add(type);
  if (type.flags & (ts.TypeFlags.Union | ts.TypeFlags.Intersection)) return type.types.some((part) => typeContainsAbortSignal(part, checker, seen));
  const names = [type.symbol?.name, type.aliasSymbol?.name, checker.typeToString(type)];
  return names.some((name) => typeof name === "string" && /\bAbortSignal\b/.test(name));
}

export function symbolUsed(node, symbols, checker) {
  let used = false;
  const visit = (child) => {
    if (used) return;
    if (ts.isIdentifier(child) && symbols.has(checker.getSymbolAtLocation(child))) { used = true; return; }
    ts.forEachChild(child, visit);
  };
  if (node) visit(node);
  return used;
}

export function forwardsSignalValue(node, symbols, checker) {
  node = unwrap(node);
  if (!node) return false;
  if (ts.isIdentifier(node) && symbols.has(checker.getSymbolAtLocation(node))) return true;
  return typeContainsAbortSignal(checker.getTypeAtLocation(node), checker) && symbolUsed(node, symbols, checker);
}

export function returnedExpressions(fn) {
  if (!fn.body) return [];
  if (!ts.isBlock(fn.body)) return [fn.body];
  const values = [];
  visitWithin(fn.body, (node) => { if (ts.isReturnStatement(node) && node.expression) values.push(node.expression); });
  return values;
}
