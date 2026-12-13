import ts from "typescript";

import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.js";
export type Dispatcher = ts.FunctionLikeDeclaration | ts.MethodSignature;
export interface RequestEntry {
  file: string;
  requestFile: string;
  requestType: string;
  dispatcher: string;
  handlerMap?: string;
 }
export interface DecoderEntry extends RequestEntry {
  expectedDecoder: string;
  operation: string;
}
export interface IpcEntry {
  file: string;
  dispatcher: string;
  variant: string;
  bridgeExport: string;
  channel: string;
  handlerFile: string;
}

export function unwrap(node: ts.Node): ts.Node {
  while (node && (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node))) node = node.expression;
  return node;
};

export const literal = (node: ts.Node): string | null => {
  node = unwrap(node);
  return node && (ts.isStringLiteralLike(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null;
};

function propertyName(node: ts.Node) {
  if (!node) return null;
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  return literal(node);
}

export function location(sourceFile: ts.SourceFile, node: ts.Node): { line: number; column: number; } | undefined {
  if (!sourceFile || !node) return undefined;
  const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
  return { line: line + 1, column: character + 1 };
}

export function source(context: SourceContext, file: string): ts.SourceFile | undefined {
  return file === context.relative(context.sourceFile.fileName) ? context.sourceFile : context.source(file);
}

function namedDeclaration<T extends ts.NamedDeclaration>(sourceFile: ts.SourceFile, name: string, predicate: (node: ts.Node) => node is T): T | null {
  let match: T | null = null;
  function visit(node: ts.Node) {
    if (match) return;
    if (predicate(node) && node.name && propertyName(node.name) === name) {
      match = node;
      return;
    }
    if (node !== sourceFile && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return match;
}

export function functionDeclaration(sourceFile: ts.SourceFile, name: string): ts.ArrowFunction | ts.MethodDeclaration | ts.FunctionDeclaration | ts.FunctionExpression | ts.MethodSignature | null {
  const declaration = namedDeclaration(sourceFile, name, (node): node is ts.FunctionDeclaration | ts.MethodDeclaration | ts.MethodSignature | ts.VariableDeclaration => ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) || ts.isMethodSignature(node) || ts.isVariableDeclaration(node) &&
      !!node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)));
  if (!declaration || !ts.isVariableDeclaration(declaration)) return declaration;
  const value = declaration.initializer;
  return value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) ? value : null;
}

export function valueDeclaration(node: ts.Node, checker: ts.TypeChecker): ts.Node | null {
  node = unwrap(node);
  if (!node) return null;
  if (ts.isObjectLiteralExpression(node)) return node;
  if (ts.isIdentifier(node)) {
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol) return null;
    let target = symbol;
    if (target.flags & ts.SymbolFlags.Alias) {
      try { target = checker.getAliasedSymbol(target); } catch { return null; }
    }
    for (const declaration of target.declarations ?? []) {
      if (ts.isVariableDeclaration(declaration) && declaration.initializer) return unwrap(declaration.initializer);
      if (ts.isPropertyAssignment(declaration)) return unwrap(declaration.initializer);
      if (ts.isExportAssignment(declaration)) return unwrap(declaration.expression);
      if (ts.isFunctionDeclaration(declaration) || ts.isMethodDeclaration(declaration)) return declaration;
    }
  }
  return null;
}

export function objectLiteral(node: ts.Node, checker: ts.TypeChecker): ts.ObjectLiteralExpression | null {
  const value = valueDeclaration(node, checker);
  return value && ts.isObjectLiteralExpression(value) ? value : null;
}

export function typeVariants(entry: RequestEntry, context: SourceContext): { variants: null; reason: string; } | { variants: string[]; reason?: undefined; } {
  const sourceFile = source(context, entry.requestFile);
  if (!sourceFile) return { variants: null, reason: `Could not load request type source ${entry.requestFile}.` };
  const declaration = namedDeclaration(sourceFile, entry.requestType, (node) =>
    ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node));
  if (!declaration) return { variants: null, reason: `Could not find request type ${entry.requestType} in ${entry.requestFile}.` };
  const type = context.checker.getTypeAtLocation(declaration.name);
  const members = type.isUnion() ? type.types : [type];
  const variants = new Set<string>();
  for (const member of members) {
    const operation = context.checker.getPropertyOfType(member, "op");
    if (!operation) return { variants: null, reason: `Request type ${entry.requestType} has a member without a literal op field.` };
    const operationType = context.checker.getTypeOfSymbolAtLocation(operation, declaration);
    const literalTypes = operationType.isUnion() ? operationType.types : [operationType];
    const values = literalTypes.filter((value) => value.isStringLiteral()).map((value) => value.value);
    if (!values.length || values.length !== literalTypes.length) {
      return { variants: null, reason: `Request type ${entry.requestType} has a non-literal op field.` };
    }
    for (const value of values) variants.add(value);
  }
  return variants.size ? { variants: [...variants].sort() } : { variants: null, reason: `Request type ${entry.requestType} has no operation variants.` };
}

export function operationExpression(node: ts.Node, fn: Dispatcher): boolean {
  node = unwrap(node);
  if (!node) return false;
  if (ts.isPropertyAccessExpression(node) && ["op", "method"].includes(node.name.text)) return true;
  if (ts.isIdentifier(node)) return ["op", "method", "operation"].includes(node.text) &&
    (fn.parameters ?? []).some((parameter) => propertyName(parameter.name) === node.text);
  return false;
}

export function switchCases(fn: Dispatcher, predicate: (expression: ts.Expression) => boolean = () => true): { cases: { value: string | null; clause: ts.CaseOrDefaultClause; switch: ts.SwitchStatement }[]; dynamicIndexes: ts.ElementAccessExpression[]; dynamicCalls: ts.CallExpression[] } {
  const cases: { value: string | null; clause: ts.CaseOrDefaultClause; switch: ts.SwitchStatement }[] = [];
  const dynamicIndexes: ts.ElementAccessExpression[] = [];
  const dynamicCalls: ts.CallExpression[] = [];
  const body = "body" in fn ? fn.body : undefined;
  if (!body) return { cases, dynamicIndexes, dynamicCalls };
  function visit(node: ts.Node) {
    if (node !== fn && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isSwitchStatement(node) && predicate(node.expression)) {
      for (const clause of node.caseBlock.clauses) {
        const value = ts.isCaseClause(clause) ? literal(clause.expression) : null;
        cases.push({ value, clause, switch: node });
      }
    }
    if (ts.isElementAccessExpression(node) && operationExpression(node.argumentExpression, fn)) dynamicIndexes.push(node);
    if (ts.isCallExpression(node) && node.arguments.some((argument) => operationExpression(argument, fn))) dynamicCalls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(body);
  return { cases, dynamicIndexes, dynamicCalls };
}

export function objectKeys(object: ts.ObjectLiteralExpression | null): { keys: string[]; dynamic: boolean; } {
  const keys: string[] = [];
  let dynamic = false;
  if (!object) return { keys, dynamic: true };
  for (const member of object.properties) {
    if (ts.isSpreadAssignment(member)) { dynamic = true; continue; }
    if (!member.name) { dynamic = true; continue; }
    const key = propertyName(member.name);
    if (key === null) dynamic = true;
    else keys.push(key);
  }
  return { keys: [...new Set(keys)], dynamic };
}

export function indexedMapKeys(expression: ts.Node, context: SourceContext): { keys: string[]; dynamic: boolean; } | null {
  const callee = unwrap(expression);
  if (!callee || !ts.isElementAccessExpression(callee)) return null;
  const map = objectLiteral(callee.expression, context.checker);
  return map ? objectKeys(map) : { keys: [], dynamic: true };
}

export function callCalleeName(call: ts.CallExpression): string | null {
  const expression = unwrap(call.expression);
  if (ts.isIdentifier(expression)) return expression.text;
  if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
  if (ts.isElementAccessExpression(expression)) return literal(expression.argumentExpression);
  return null;
}

export function callDecoder(call: ts.CallExpression, expected: string): string | null {
  const expression = unwrap(call.expression);
  if (ts.isIdentifier(expression)) {
    return expression.text === expected.split(".").at(-1) || /^(?:decode|parse|validate|deserialize)/i.test(expression.text) ||
      /(?:response|schema|decoder)$/i.test(expression.text)
      ? expression.text : null;
  }
  if (!ts.isPropertyAccessExpression(expression)) return null;
  if (!["parse", "safeParse", "parseAsync", "safeParseAsync", "decode", "deserialize", "validate"].includes(expression.name.text)) {
    const text = expression.getText(call.getSourceFile());
    return text === expected || /^(?:decode|parse|validate|deserialize)/i.test(expression.name.text) ||
      /(?:response|schema|decoder)$/i.test(expression.name.text) ? text : null;
  }
  const receiver = unwrap(expression.expression);
  if (ts.isIdentifier(receiver)) return receiver.text;
  if (ts.isPropertyAccessExpression(receiver)) return receiver.getText(call.getSourceFile());
  return "<dynamic>";
}

export function functionCalls(fn: Dispatcher): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const body = "body" in fn ? fn.body : undefined;
  if (!body) return calls;
  function visit(node: ts.Node) {
    if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  }
  visit(body);
  return calls;
}

export function staticString(node: ts.Node, checker: ts.TypeChecker, seen = new Set<string>()): string | null {
  const value = literal(node);
  if (value !== null) return value;
  node = unwrap(node);
  if (!node || !ts.isIdentifier(node) || seen.has(node.text)) return null;
  const next = new Set([...seen, node.text]);
  const initializer = valueDeclaration(node, checker);
  return initializer ? staticString(initializer, checker, next) : null;
}

const selectorExpression = (node: ts.Node) => {
  node = unwrap(node);
  if (ts.isIdentifier(node)) return ["variant", "platform", "environment", "buildVariant"].includes(node.text);
  if (!ts.isPropertyAccessExpression(node)) return false;
  const path = node.getText(node.getSourceFile());
  return ["process.platform", "process.env.NODE_ENV", "process.env.MONOATLAS_VARIANT", "process.env.BUILD_VARIANT",
    "import.meta.env.MODE", "import.meta.env.VITE_VARIANT"].includes(path);
};

export function conditionForVariant(node: ts.Node, variant: string, checker: ts.TypeChecker, seen = new Set<string>()): boolean | null {
  node = unwrap(node);
  if (!node) return null;
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
    const result = conditionForVariant(node.operand, variant, checker, seen);
    return result === null ? null : !result;
  }
  if (ts.isBinaryExpression(node)) {
    const left = conditionForVariant(node.left, variant, checker, seen);
    const right = conditionForVariant(node.right, variant, checker, seen);
    if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) return left === false || right === false ? false : left === true && right === true ? true : null;
    if (node.operatorToken.kind === ts.SyntaxKind.BarBarToken) return left === true || right === true ? true : left === false && right === false ? false : null;
    if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(node.operatorToken.kind)) {
      if (left !== null && right !== null) {
        const equal = left === right;
        return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind) ? equal : !equal;
      }
      const leftText = staticString(node.left, checker);
      const rightText = staticString(node.right, checker);
      if (selectorExpression(node.left) && rightText !== null || selectorExpression(node.right) && leftText !== null) {
        const equal = (selectorExpression(node.left) ? rightText : leftText) === variant;
        return [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(node.operatorToken.kind) ? equal : !equal;
      }
    }
  }
  if (ts.isIdentifier(node) && !seen.has(node.text)) {
    const initializer = valueDeclaration(node, checker);
    if (initializer && initializer !== node) return conditionForVariant(initializer, variant, checker, new Set([...seen, node.text]));
  }
  return null;
}
