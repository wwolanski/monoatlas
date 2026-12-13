import ts from "typescript";

import {
  callCalleeName, conditionForVariant, functionCalls, functionDeclaration, indexedMapKeys, literal, location,
  objectLiteral, operationExpression, source, staticString, unwrap, valueDeclaration,
} from "#src/features/analysis/infrastructure/operation-contracts/protocol-ast.js";
import type { Dispatcher, IpcEntry } from "#src/features/analysis/infrastructure/operation-contracts/protocol-ast.types.js";
import type { SourceContext } from "#src/features/analysis/infrastructure/operation-contracts/source-context.types.js";
type State = boolean | null;
interface Method { name: string; location: ReturnType<typeof location>; certain: boolean }

function identifierReference(sourceFile: ts.SourceFile, name: string): ts.Identifier | null {
  let found: ts.Identifier | null = null;
  function visit(node: ts.Node) {
    if (found) return;
    if (ts.isIdentifier(node) && node.text === name) { found = node; return; }
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  return found;
}

function operationSwitch(node: ts.Node, fn: Dispatcher) {
  node = unwrap(node);
  return ts.isPropertyAccessExpression(node) && ["op", "method"].includes(node.name.text) || operationExpression(node, fn);
}

function combineVariant(parent: State, condition: State) {
  if (parent === false || condition === false) return false;
  return parent === true && condition === true ? true : null;
}

function variantSelector(node: ts.Node) {
  node = unwrap(node);
  if (ts.isIdentifier(node)) return ["variant", "platform", "environment", "buildVariant"].includes(node.text);
  if (!ts.isPropertyAccessExpression(node)) return false;
  return ["process.platform", "process.env.NODE_ENV", "process.env.MONOATLAS_VARIANT", "process.env.BUILD_VARIANT",
    "import.meta.env.MODE", "import.meta.env.VITE_VARIANT"].includes(node.getText(node.getSourceFile()));
}

function walkVariant(node: ts.Node | undefined, variant: string, checker: ts.TypeChecker, visit: (node: ts.Node, state: State) => void, state: State = true) {
  if (!node) return;
  visit(node, state);
  if (state === false) {
    ts.forEachChild(node, (child) => walkVariant(child, variant, checker, visit, false));
    return;
  }
  if (ts.isSwitchStatement(node) && variantSelector(node.expression)) {
    const clauses = node.caseBlock.clauses;
    const selected = clauses.find((clause) => ts.isCaseClause(clause) && literal(clause.expression) === variant);
    const fallback = clauses.find((clause) => ts.isDefaultClause(clause));
    const active = selected ?? fallback;
    for (const clause of clauses) walkVariant(clause, variant, checker, visit,
      combineVariant(state, clause === active));
    return;
  }
  if (ts.isIfStatement(node)) {
    const test = conditionForVariant(node.expression, variant, checker);
    walkVariant(node.thenStatement, variant, checker, visit, combineVariant(state, test));
    if (node.elseStatement) walkVariant(node.elseStatement, variant, checker,
      visit, combineVariant(state, test === null ? null : !test));
    return;
  }
  if (ts.isConditionalExpression(node)) {
    const test = conditionForVariant(node.condition, variant, checker);
    walkVariant(node.whenTrue, variant, checker, visit, combineVariant(state, test));
    walkVariant(node.whenFalse, variant, checker, visit, combineVariant(state, test === null ? null : !test));
    return;
  }
  ts.forEachChild(node, (child) => walkVariant(child, variant, checker, visit, state));
}

function functionValue(expression: ts.Node, context: SourceContext) {
  const value = unwrap(expression);
  if (value && (ts.isFunctionExpression(value) || ts.isArrowFunction(value) || ts.isFunctionDeclaration(value))) return value;
  const resolved = valueDeclaration(value, context.checker);
  return resolved && (ts.isFunctionExpression(resolved) || ts.isArrowFunction(resolved) || ts.isFunctionDeclaration(resolved))
    ? resolved : null;
}

function bridgeExposures(entry: IpcEntry, context: SourceContext) {
  const exposures: { expression: ts.Expression | null; state: State }[] = [];
  let conditionalExposure = false;
  let evaluatedAway = false;
  let dynamicName = false;
  walkVariant(context.sourceFile, entry.variant, context.checker, (node, state) => {
    if (!ts.isCallExpression(node) || callCalleeName(node) !== "exposeInMainWorld") return;
    const name = node.arguments[0] ? staticString(node.arguments[0], context.checker) : null;
    if (name !== entry.bridgeExport) {
      if (name === null && state !== false) dynamicName = true;
      return;
    }
    if (state === false) { evaluatedAway = true; return; }
    if (state === null) conditionalExposure = true;
    exposures.push({ expression: node.arguments[1] ?? null, state });
  });
  if (exposures.length) return { exposures, conditionalExposure };
  if (evaluatedAway) return { exposures: [], conditionalExposure: false };
  const bridge = identifierReference(context.sourceFile, entry.bridgeExport);
  return bridge ? { exposures: [{ expression: bridge, state: true }], conditionalExposure: false }
    : { exposures: [], conditionalExposure: dynamicName };
}

function bridgeOperations(entry: IpcEntry, context: SourceContext) {
  const exposures = bridgeExposures(entry, context);
  const methods = new Map<string, Method>();
  const unresolvedMethods = new Set<string>();
  let dynamicBridge = exposures.conditionalExposure;
  let unknownInvocation = false;

  const recordInvoke = (fn: Dispatcher, state: State) => {
    const root = "body" in fn ? fn.body ?? fn : fn;
    walkVariant(root, entry.variant, context.checker, (node, branchState) => {
      if (branchState === false || !ts.isCallExpression(node) || callCalleeName(node) !== "invoke") return;
      const channel = node.arguments[0] ? staticString(node.arguments[0], context.checker) : null;
      if (channel !== entry.channel) {
        if (channel === null) unknownInvocation = true;
        return;
      }
      const method = node.arguments[1] ? staticString(node.arguments[1], context.checker) : null;
      if (!method) { unknownInvocation = true; return; }
      const certain = branchState === true && state === true;
      const previous = methods.get(method);
      methods.set(method, { name: method, location: location(node.getSourceFile(), node.arguments[1]), certain: certain || previous?.certain === true });
      if (certain || previous?.certain === true) unresolvedMethods.delete(method);
      else unresolvedMethods.add(method);
    }, state);
  };

  const visitObject = (expression: ts.Node | null, state: State, active = new Set<ts.Node>()): void => {
    if (!expression) { dynamicBridge = true; return; }
    let value = unwrap(expression);
    if (ts.isIdentifier(value)) {
      const resolved = valueDeclaration(value, context.checker);
      if (resolved && resolved !== value) value = unwrap(resolved);
    }
    if (ts.isConditionalExpression(value)) {
      const test = conditionForVariant(value.condition, entry.variant, context.checker);
      visitObject(value.whenTrue, combineVariant(state, test), active);
      visitObject(value.whenFalse, combineVariant(state, test === null ? null : !test), active);
      return;
    }
    const object = objectLiteral(value, context.checker);
    if (!object) { dynamicBridge = true; return; }
    if (active.has(object)) { dynamicBridge = true; return; }
    const next = new Set([...active, object]);
    for (const member of object.properties) {
      if (ts.isSpreadAssignment(member)) {
        const spread = unwrap(member.expression);
        if (ts.isObjectLiteralExpression(spread) || ts.isConditionalExpression(spread) || ts.isIdentifier(spread)) visitObject(spread, state, next);
        else dynamicBridge = true;
        continue;
      }
      if (ts.isMethodDeclaration(member)) { recordInvoke(member, state); continue; }
      if (!ts.isPropertyAssignment(member)) continue;
      const initializer = unwrap(member.initializer);
      const fn = functionValue(initializer, context);
      if (fn) { recordInvoke(fn, state); continue; }
      if (ts.isObjectLiteralExpression(initializer) || ts.isConditionalExpression(initializer) || ts.isIdentifier(initializer)) {
        visitObject(initializer, state, next);
      }
    }
  };

  for (const exposure of exposures.exposures) visitObject(exposure.expression, exposure.state);
  return { methods: [...methods.values()], unresolvedMethods: [...unresolvedMethods], dynamicBridge, unknownInvocation };
}

function dispatcherRegistration(handlerFile: ts.SourceFile, entry: IpcEntry, context: SourceContext) {
  let matched = false;
  let uncertain = false;
  let conflicting = false;
  let unknown = false;
  walkVariant(handlerFile, entry.variant, context.checker, (node, state) => {
    if (!ts.isCallExpression(node) || callCalleeName(node) !== "handle") return;
    const channel = node.arguments[0] ? staticString(node.arguments[0], context.checker) : null;
    if (channel === null) { if (state !== false) unknown = true; return; }
    if (channel !== entry.channel) return;
    const callback = unwrap(node.arguments[1]);
    if (!callback) { if (state === true) conflicting = true; else if (state === null) uncertain = true; return; }
    const direct = ts.isIdentifier(callback) && callback.text === entry.dispatcher;
    const delegates = (ts.isFunctionExpression(callback) || ts.isArrowFunction(callback)) &&
      functionCalls(callback).some((call) => callCalleeName(call) === entry.dispatcher);
    if (direct || delegates) {
      if (state === true) matched = true;
      else if (state === null) uncertain = true;
    } else if (state === true) conflicting = true;
    else if (state === null) uncertain = true;
  });
  return { matched, uncertain, conflicting, unknown };
}

function ipcDispatch(entry: IpcEntry, context: SourceContext, handlerFile: ts.SourceFile, methods: Method[]) {
  const fn = functionDeclaration(handlerFile, entry.dispatcher);
  if (!fn) return { handledMethods: [], unresolvedMethods: [], unknownReason: `Could not find IPC dispatcher ${entry.dispatcher} in ${entry.handlerFile}.` };
  const expected = new Set(methods.map(({ name }) => name));
  const handled = new Set<string>();
  const unresolved = new Set<string>();
  let dynamic = false;
  walkVariant("body" in fn ? fn.body : undefined, entry.variant, context.checker, (node, state) => {
    if (state === false) return;
    if (ts.isSwitchStatement(node) && operationSwitch(node.expression, fn)) {
      for (const clause of node.caseBlock.clauses) {
        if (!ts.isCaseClause(clause)) continue;
        const method = literal(clause.expression);
        if (!method || !expected.has(method)) continue;
        if (state === true) handled.add(method);
        else unresolved.add(method);
      }
    }
    if (ts.isElementAccessExpression(node) && operationExpression(node.argumentExpression, fn)) {
      const map = indexedMapKeys(node, context);
      if (!map) dynamic = true;
      else {
        for (const method of map.keys) if (expected.has(method) && state === true) handled.add(method);
        if (map.dynamic || state === null) dynamic = true;
      }
    }
    if (ts.isCallExpression(node) && node.arguments.some((argument) => operationExpression(argument, fn))) dynamic = true;
  });
  if (dynamic) for (const method of expected) if (!handled.has(method)) unresolved.add(method);
  return {
    handledMethods: [...handled], unresolvedMethods: [...unresolved],
    dispatcherLocation: location(handlerFile, fn.name ?? fn),
    evidence: { dispatcher: entry.dispatcher, handledMethods: [...handled] },
  };
}

export function collectIpcReachability(entry: IpcEntry, context: SourceContext): ReturnType<typeof bridgeOperations> & Partial<Omit<ReturnType<typeof ipcDispatch>, "unresolvedMethods">> & { unknownReason?: string } {
  const exposed = bridgeOperations(entry, context);
  if (!exposed.methods.length && !exposed.dynamicBridge && !exposed.unknownInvocation) return exposed;
  const handlerFile = source(context, entry.handlerFile);
  if (!handlerFile) return { ...exposed, unknownReason: `Could not load IPC handler source ${entry.handlerFile}.` };
  const registered = dispatcherRegistration(handlerFile, entry, context);
  if (!registered.matched && (registered.uncertain || registered.conflicting || registered.unknown)) {
    return { ...exposed, unknownReason: `The ${entry.channel} IPC handler does not statically reach ${entry.dispatcher} for variant ${entry.variant}.` };
  }
  if (!registered.matched) return { ...exposed, handledMethods: [], unresolvedMethods: exposed.unresolvedMethods };
  return { ...exposed, ...ipcDispatch(entry, context, handlerFile, exposed.methods) };
}
