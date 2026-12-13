import ts from "typescript";

import {
  callName, functionValue, forwardsSignalValue, identifier, location, namedDeclaration, sourcePath,
  staticName, symbolUsed, typeContainsAbortSignal, unwrap, visitWithin,
} from "#src/features/analysis/infrastructure/operation-contracts/data-utils.js";
import type { CancellationEntry } from "#src/features/analysis/infrastructure/operation-contracts/data.types.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";

type CancellationFacts = { file: string; operation: string; implementation: string } & (
  | { unknown: string; line?: number; column?: number }
  | { forwarded: boolean; line: number; column: number; evidence?: { expectedSignalIndex: number; call: string; reason: string } }
);

function containsArguments(node: ts.Node, fn: ts.FunctionExpression | ts.ArrowFunction) {
  if (!node || ts.isArrowFunction(fn)) return false;
  let found = false;
  visitWithin(node, (child) => { if (ts.isIdentifier(child) && child.text === "arguments") found = true; });
  return found;
}

function appliedOperation(call: ts.CallExpression, targetName: string) {
  const callee = unwrap(call.expression);
  if (!ts.isPropertyAccessExpression(callee) && !ts.isElementAccessExpression(callee)) return false;
  if (staticName(callee) === "apply" && identifier(unwrap(callee.expression)) === targetName) return true;
  return staticName(callee) === "apply" && identifier(unwrap(callee.expression)) === "Reflect" &&
    identifier(unwrap(call.arguments[0])) === targetName;
}

function arrayForwardsSignal(expression: ts.Expression, signalIndex: number, aliases: Set<ts.Symbol>, fn: ts.FunctionExpression | ts.ArrowFunction, checker: ts.TypeChecker): boolean {
  expression = unwrap(expression);
  if (containsArguments(expression, fn) || forwardsSignalValue(expression, aliases, checker)) return true;
  if (!ts.isArrayLiteralExpression(expression)) return false;
  const element = expression.elements[signalIndex];
  if (!element) return false;
  return ts.isSpreadElement(element)
    ? arrayForwardsSignal(element.expression, 0, aliases, fn, checker)
    : forwardsSignalValue(element, aliases, checker);
}

function argumentSlotForwardsSignal(expression: ts.Expression, signalIndex: number, fn: ts.FunctionExpression | ts.ArrowFunction) {
  expression = unwrap(expression);
  return !ts.isArrowFunction(fn) && ts.isElementAccessExpression(expression) &&
    identifier(unwrap(expression.expression)) === "arguments" &&
    ts.isNumericLiteral(expression.argumentExpression) && Number(expression.argumentExpression.text) === signalIndex;
}

function callForwardsSignal(call: ts.CallExpression, signalIndex: number, aliases: Set<ts.Symbol>, fn: ts.FunctionExpression | ts.ArrowFunction, targetName: string, checker: ts.TypeChecker) {
  const callee = unwrap(call.expression);
  if ((ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) && staticName(callee) === "apply" && identifier(unwrap(callee.expression)) === targetName) {
    return arrayForwardsSignal(call.arguments[1], signalIndex, aliases, fn, checker);
  }
  if (staticName(callee) === "apply" && ts.isPropertyAccessExpression(callee) && identifier(callee.expression) === "Reflect" &&
      identifier(unwrap(call.arguments[0])) === targetName &&
      arrayForwardsSignal(call.arguments[2], signalIndex, aliases, fn, checker)) return true;

  let position = 0;
  for (const argument of call.arguments) {
    if (ts.isSpreadElement(argument)) {
      if (position <= signalIndex && arrayForwardsSignal(argument.expression, signalIndex - position, aliases, fn, checker)) return true;
      return false;
    }
    if (position === signalIndex && (forwardsSignalValue(argument, aliases, checker) || argumentSlotForwardsSignal(argument, signalIndex, fn))) return true;
    position += 1;
  }
  return false;
}

export function collectCancellableOperation(entry: CancellationEntry, context: SourceContext): CancellationFacts {
  const { sourceFile, checker } = context;
  const base = { file: sourcePath(context), operation: entry.operation, implementation: entry.implementation };
  if (!checker) return { ...base, unknown: "TypeScript type information is unavailable for the cancellable operation." };
  const declaration = namedDeclaration(sourceFile, entry.implementation);
  if (!declaration || !ts.isVariableDeclaration(declaration) || !declaration.type) {
    return { ...base, unknown: `Typed implementation variable '${entry.implementation}' was not found in ${base.file}.` };
  }
  const implementation = functionValue(declaration);
  if (!implementation || !(ts.isFunctionExpression(implementation) || ts.isArrowFunction(implementation))) {
    return { ...base, unknown: `Implementation '${entry.implementation}' is not a function assigned to an explicitly typed variable.` };
  }
  const expectedType = checker.getTypeAtLocation(declaration.type);
  const signature = expectedType.getCallSignatures()[0];
  if (!signature) return { ...base, unknown: `The declared type of '${entry.implementation}' has no callable signature.` };
  const signalIndex = signature.parameters.findIndex((parameter) =>
    typeContainsAbortSignal(checker.getTypeOfSymbolAtLocation(parameter, declaration), checker));
  if (signalIndex < 0) return { ...base, unknown: `The declared operation '${entry.operation}' has no statically recognizable AbortSignal parameter.` };
  const actualParameter = implementation.parameters[signalIndex];
  const restIndex = implementation.parameters.findIndex(({ dotDotDotToken }) => Boolean(dotDotDotToken));
  const restParameter = restIndex >= 0 && signalIndex >= restIndex ? implementation.parameters[restIndex] : null;
  const signalParameter = actualParameter ?? restParameter;
  const signalSymbol = signalParameter && checker.getSymbolAtLocation(signalParameter.name);
  const at = location(sourceFile, implementation);

  const aliases = new Set(signalSymbol ? [signalSymbol] : []);
  let changed = true;
  while (changed) {
    changed = false;
    visitWithin(implementation.body, (node) => {
      if (!ts.isVariableDeclaration(node) || !node.initializer || !identifier(node.name)) return;
      const local = checker.getSymbolAtLocation(node.name);
      if (local && !aliases.has(local) && symbolUsed(node.initializer, aliases, checker)) {
        aliases.add(local);
        changed = true;
      }
    });
  }
  const targetName = entry.operation.split(".").at(-1) ?? "";
  const calls: ts.CallExpression[] = [];
  visitWithin(implementation.body, (node) => {
    if (ts.isCallExpression(node) && (callName(node) === targetName || appliedOperation(node, targetName))) calls.push(node);
  });
  if (!calls.length) return { ...base, ...at, unknown: `No direct call to operation '${entry.operation}' was found inside '${entry.implementation}'.` };
  const dropped = calls.find((call) => !callForwardsSignal(call, signalIndex, aliases, implementation, targetName, checker));
  return {
    ...base,
    ...at,
    forwarded: !dropped,
    ...(dropped ? { evidence: { expectedSignalIndex: signalIndex, call: dropped.getText(sourceFile), reason: "caller-signal-not-forwarded" } } : {}),
  };
}
