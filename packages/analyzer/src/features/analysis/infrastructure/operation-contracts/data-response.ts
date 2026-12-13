import ts from "typescript";

import {
  callName, functionValue, identifier, location, namedDeclaration, returnedExpressions, sourcePath, staticName, unwrap, visitWithin,
} from "#src/features/analysis/infrastructure/operation-contracts/data-utils.js";
import type { ResponseEntry } from "#src/features/analysis/infrastructure/operation-contracts/data.types.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";

type ResponseFacts = { file: string; adapter: string; operation?: string } & (
  | { unknown: string }
  | { safe: boolean }
  | { findings: { resultType: string; expression: string; line: number; column: number }[] }
);

function returnedObject(factory: ts.FunctionLikeDeclaration, checker: ts.TypeChecker) {
  if (!factory.body) return null;
  const returns: ts.Expression[] = [];
  visitWithin(factory.body, (node) => { if (ts.isReturnStatement(node) && node.expression) returns.push(unwrap(node.expression)); });
  for (const value of returns) {
    if (ts.isObjectLiteralExpression(value)) return value;
    if (!ts.isIdentifier(value)) continue;
    const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer) {
      const initializer = unwrap(declaration.initializer);
      if (ts.isObjectLiteralExpression(initializer)) return initializer;
    }
  }
  return null;
}

function objectOperation(object: ts.ObjectLiteralExpression, name: string) {
  for (const member of object.properties) {
    if (ts.isSpreadAssignment(member)) continue;
    const memberName = ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name) ? member.name.text : null;
    if (memberName !== name) continue;
    if (ts.isMethodDeclaration(member)) return member;
    if (ts.isPropertyAssignment(member)) {
      const value = unwrap(member.initializer);
      if (ts.isFunctionExpression(value) || ts.isArrowFunction(value)) return value;
    }
  }
  return null;
}

function valueTypeText(node: ts.Node, checker: ts.TypeChecker) {
  return checker.typeToString(checker.getTypeAtLocation(node));
}

function typeNodeResult(typeNode: ts.TypeNode, checker: ts.TypeChecker) {
  if (ts.isTypeReferenceNode(typeNode) && typeNode.typeArguments?.length) {
    const name = typeNode.typeName.getText(typeNode.getSourceFile());
    if (["Promise", "PromiseLike", "Awaited"].includes(name)) return valueTypeText(typeNode.typeArguments[0], checker);
  }
  return valueTypeText(typeNode, checker);
}

function assertedResultType(expression: ts.Expression, checker: ts.TypeChecker) {
  let node = expression;
  while (node) {
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) return typeNodeResult(node.type, checker);
    if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isSatisfiesExpression(node) || ts.isAwaitExpression(node)) {
      node = node.expression;
      continue;
    }
    return null;
  }
  return null;
}

function declaredResultType(fn: ts.FunctionLikeDeclaration, checker: ts.TypeChecker) {
  if (fn.type) return typeNodeResult(fn.type, checker);
  for (const expression of returnedExpressions(fn)) {
    const asserted = assertedResultType(expression, checker);
    if (asserted) return asserted;
  }
  const signature = checker.getTypeAtLocation(fn).getCallSignatures()[0];
  if (!signature) return "unknown";
  const awaited = checker.getAwaitedType(checker.getReturnTypeOfSignature(signature));
  const text = awaited ? checker.typeToString(awaited) : "unknown";
  return text.startsWith("Awaited<") && text.endsWith(">") ? text.slice(8, -1) : text;
}

function isGlobalResponse(type: ts.Type, checker: ts.TypeChecker) {
  if (type?.symbol?.name !== "Response" && type?.aliasSymbol?.name !== "Response") return false;
  if (checker.typeToString(type).startsWith("typeof Response")) return false;
  const declarations = [...(type.symbol?.declarations ?? []), ...(type.aliasSymbol?.declarations ?? [])];
  return declarations.some((declaration) => declaration.getSourceFile().isDeclarationFile);
}

function isGlobalFetch(node: ts.Node, checker: ts.TypeChecker) {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol?.name === "fetch" && symbol.declarations?.some((declaration) => declaration.getSourceFile().isDeclarationFile);
}

function rawExternalResponse(expression: ts.Expression, checker: ts.TypeChecker, readers: readonly string[]) {
  expression = unwrap(expression);
  if (!ts.isCallExpression(expression)) return false;
  const callee = unwrap(expression.expression);
  const name = callName(expression);
  if (name && readers.includes(name)) return true;
  if (identifier(callee) === "fetch") return isGlobalFetch(callee, checker);
  if (staticName(callee) !== "json" || !ts.isPropertyAccessExpression(callee)) return false;
  return isGlobalResponse(checker.getTypeAtLocation(callee.expression), checker);
}

export function collectResponseData(entry: ResponseEntry, context: SourceContext): ResponseFacts {
  const { sourceFile, checker } = context;
  const file = sourcePath(context);
  if (!checker) return { file, adapter: entry.adapter, unknown: "TypeScript type information is unavailable for the response adapter." };
  const declaration = namedDeclaration(sourceFile, entry.adapter);
  const adapter = declaration && functionValue(declaration);
  const object = entry.operation && adapter && returnedObject(adapter, checker);
  const operation = entry.operation ? object && objectOperation(object, entry.operation) : adapter;
  if (!operation) return { file, adapter: entry.adapter, ...(entry.operation ? { operation: entry.operation } : {}),
    unknown: entry.operation ? `Could not resolve '${entry.adapter}.${entry.operation}' as a returned operation in ${file}.` :
      `Could not resolve '${entry.adapter}' as a declared response operation in ${file}.` };
  const resultType = declaredResultType(operation, checker);
  if (resultType === "unknown" || resultType === "void" || resultType === "never" || /^Response(?:\b|<)/.test(resultType)) {
    return { file, adapter: entry.adapter, ...(entry.operation ? { operation: entry.operation } : {}), safe: true };
  }
  const findings = [];
  for (const expression of returnedExpressions(operation)) {
    if (rawExternalResponse(expression, checker, entry.readers ?? [])) findings.push({ ...location(sourceFile, expression), resultType, expression: expression.getText(sourceFile) });
  }
  return { file, adapter: entry.adapter, ...(entry.operation ? { operation: entry.operation } : {}), findings };
}
