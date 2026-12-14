import ts from "typescript";

import {
  callDecoder, functionCalls, functionDeclaration, indexedMapKeys, literal, location, objectKeys, objectLiteral,
  operationExpression, staticString, switchCases, typeVariants, unwrap, valueDeclaration,
} from "#src/features/analysis/infrastructure/operation-contracts/protocol-ast.js";
import type { Dispatcher, RequestEntry, IpcEntry } from "#src/features/analysis/infrastructure/operation-contracts/protocol-ast.types.js";
import { collectIpcReachability } from "#src/features/analysis/infrastructure/operation-contracts/protocol-ipc.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";

interface DecoderEntry extends RequestEntry {
  expectedDecoder: string;
  operation: string;
}

const identifierReference = (sourceFile: ts.SourceFile, name: string): ts.Identifier | null => {
  let found: ts.Identifier | null = null;
  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === name) { found = node; return; }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
};

function operationSwitch(node: ts.Node, fn: Dispatcher) {
  node = unwrap(node);
  return ts.isPropertyAccessExpression(node) && ["op", "method"].includes(node.name.text) ||
    operationExpression(node, fn);
}

function mapForName(sourceFile: ts.SourceFile, name: string, context: SourceContext) {
  const reference = identifierReference(sourceFile, name);
  if (!reference) return { keys: [], dynamic: true, found: false };
  const object = objectLiteral(reference, context.checker);
  return { ...objectKeys(object), found: Boolean(object) };
}

function requestDispatcher(entry: RequestEntry, context: SourceContext) {
  const fn = functionDeclaration(context.sourceFile, entry.dispatcher);
  if (!fn) return { unknownReason: `Could not find dispatcher ${entry.dispatcher} in ${entry.file}.` };
  const variants = typeVariants(entry, context);
  if (!variants.variants) return { unknownReason: variants.reason };
  const dispatch = switchCases(fn, (expression) => operationSwitch(expression, fn));
  const cases = new Set(dispatch.cases.filter(({ value }) => value !== null).map(({ value }) => value));
  const keys = new Set(cases);
  let dynamicMap = false;
  let hasDynamicDelegation = dispatch.dynamicCalls.length > 0;
  for (const index of dispatch.dynamicIndexes) {
    const map = indexedMapKeys(index, context);
    if (map) {
      for (const key of map.keys) keys.add(key);
      dynamicMap ||= map.dynamic;
      hasDynamicDelegation ||= map.dynamic;
    }
  }
  if (entry.handlerMap) {
    const map = mapForName(context.sourceFile, entry.handlerMap, context);
    if (!map.found) dynamicMap = true;
    for (const key of map.keys) keys.add(key);
    dynamicMap ||= map.dynamic;
    hasDynamicDelegation ||= map.dynamic;
  }
  const handledVariants = variants.variants.filter((variant) => keys.has(variant));
  const unresolvedVariants = dynamicMap || hasDynamicDelegation
    ? variants.variants.filter((variant) => !keys.has(variant)) : [];
  return {
    variants: variants.variants,
    handledVariants,
    unresolvedVariants,
    dispatcherLocation: location(context.sourceFile, fn.name ?? fn),
    evidence: { dispatcher: entry.dispatcher, variants: variants.variants, handledVariants },
  };
}

function branchForOperation(fn: Dispatcher, operation: string) {
  const matches: { nodes: readonly ts.Statement[]; location: ReturnType<typeof location> }[] = [];
  const body = "body" in fn ? fn.body : undefined;
  if (!body) return matches;
  function visit(node: ts.Node) {
    if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
    if (ts.isSwitchStatement(node) && operationSwitch(node.expression, fn)) {
      const clauses = node.caseBlock.clauses;
      let matched = false;
      for (let index = 0; index < clauses.length; index += 1) {
        const clause = clauses[index];
        if (!ts.isCaseClause(clause) || literal(clause.expression) !== operation) continue;
        matched = true;
        let body = clause.statements;
        for (let next = index + 1; body.length === 0 && next < clauses.length; next += 1) {
          if (ts.isDefaultClause(clauses[next])) break;
          body = clauses[next].statements;
        }
        matches.push({ nodes: body, location: location(fn.getSourceFile(), clause) });
      }
      if (!matched) {
        const fallback = clauses.find((clause) => ts.isDefaultClause(clause));
        if (fallback) matches.push({ nodes: fallback.statements, location: location(fn.getSourceFile(), fallback) });
      }
    }
    if (ts.isIfStatement(node)) {
      const condition = unwrap(node.expression);
      if (ts.isBinaryExpression(condition) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(condition.operatorToken.kind)) {
        const left = literal(condition.left);
        const right = literal(condition.right);
        const selector = left === operation && operationExpression(condition.right, fn) || right === operation && operationExpression(condition.left, fn);
        if (selector) matches.push({ nodes: [node.thenStatement], location: location(fn.getSourceFile(), node) });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(body);
  return matches;
}

function containsOperation(node: ts.Node, fn: Dispatcher) {
  let found = false;
  function visit(child: ts.Node) {
    if (found) return;
    if (operationExpression(child, fn)) { found = true; return; }
    ts.forEachChild(child, visit);
  }
  visit(node);
  return found;
}

function sharedDecoderOperations(entry: DecoderEntry, context: SourceContext) {
  const rule = context.config?.tooling?.rules?.["API-018"] as { options?: { entries?: DecoderEntry[] } } | undefined;
  const configured = rule?.options?.entries ?? [];
  const siblings = configured.filter((candidate) => candidate.expectedDecoder === entry.expectedDecoder &&
    candidate.requestType === entry.requestType && candidate.requestFile === entry.requestFile);
  return [...new Set(siblings.map(({ operation }) => operation))];
}

function decoderSelectsOperation(decoderCall: ts.CallExpression | undefined, expectedDecoder: string, operations: string[], context: SourceContext, caller: Dispatcher) {
  const receivesOperation = decoderCall?.arguments.some((argument) =>
    operations.includes(staticString(argument, context.checker) ?? "") || containsOperation(argument, caller));
  if (!receivesOperation) return false;
  const decoderName = expectedDecoder.split(".").at(-1) ?? "";
  const reference = identifierReference(context.sourceFile, decoderName);
  const resolved = reference && valueDeclaration(reference, context.checker);
  const declaration = resolved && ts.isFunctionLike(resolved) && "body" in resolved && resolved.body ? resolved : functionDeclaration(context.sourceFile, decoderName);
  if (!declaration) return false;
  const dispatch = switchCases(declaration, (expression) => operationSwitch(expression, declaration));
  const cases = new Set(dispatch.cases.filter(({ value }) => value !== null).map(({ value }) => value));
  return operations.length > 1 && operations.every((operation) => cases.has(operation));
}

function successDecoder(entry: DecoderEntry, context: SourceContext) {
  const variants = typeVariants(entry, context);
  if (!variants.variants) return { unknownReason: variants.reason };
  if (!variants.variants.includes(entry.operation)) return { operationPresent: false };
  const fn = functionDeclaration(context.sourceFile, entry.dispatcher);
  if (!fn) return { unknownReason: `Could not find dispatcher ${entry.dispatcher} in ${entry.file}.` };
  const branches = branchForOperation(fn, entry.operation);
  if (!branches.length) {
    const dynamic = functionCalls(fn).some((call) => call.arguments.some((argument) => containsOperation(argument, fn)) ||
      ts.isElementAccessExpression(unwrap(call.expression)));
    return dynamic ? { operationPresent: true, dynamicDecoder: true } : {
      operationPresent: true, actualDecoder: "<none>", decoderLocation: location(context.sourceFile, fn.name ?? fn),
    };
  }
  const decoderCalls: { name: string; node: ts.CallExpression }[] = [];
  let dynamicDecoder = false;
  for (const branch of branches) for (const statement of branch.nodes) {
    function visit(node: ts.Node) {
      if (node !== statement && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
      if (ts.isCallExpression(node)) {
        const name = callDecoder(node, entry.expectedDecoder);
        if (name) decoderCalls.push({ name, node });
        else if (ts.isElementAccessExpression(unwrap(node.expression))) dynamicDecoder = true;
      }
      ts.forEachChild(node, visit);
    }
    visit(statement);
  }
  const decoders = [...new Set(decoderCalls.map(({ name }) => name))];
  if (dynamicDecoder || decoders.includes("<dynamic>") || decoders.length > 1) return {
    operationPresent: true, dynamicDecoder: true,
    decoderLocation: decoderCalls[0] ? location(context.sourceFile, decoderCalls[0].node) : branches[0].location,
  };
  const actualDecoder = decoders[0] ?? "<none>";
  const actualCall = decoderCalls[0]?.node;
  const sharedOperations = sharedDecoderOperations(entry, context);
  const sharedDecoderUnresolved = actualDecoder === entry.expectedDecoder && sharedOperations.length > 1 &&
    !decoderSelectsOperation(actualCall, entry.expectedDecoder, sharedOperations, context, fn);
  return {
    operationPresent: true,
    actualDecoder,
    decoderLocation: actualCall ? location(context.sourceFile, actualCall) : branches[0].location,
    sharedDecoderUnresolved,
    evidence: { operation: entry.operation, actualDecoder, expectedDecoder: entry.expectedDecoder },
  };
}

export function collectProtocolFacts(ruleId: string, entry: RequestEntry | DecoderEntry | IpcEntry, context: SourceContext): Record<string, unknown> {
  if (ruleId === "API-017" && "requestFile" in entry) return requestDispatcher(entry, context);
  if (ruleId === "API-018" && "expectedDecoder" in entry) return successDecoder(entry, context);
  if (ruleId === "API-019" && "channel" in entry) return collectIpcReachability(entry, context);
  return {};
}
