import { complete, initializer, key, properties, property, string, targets, transitions, unwrap, value } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/xstate/ast.js";
import { resolveTarget } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/xstate/machine.js";

export function initialState(context, tree, report) {
  for (const state of tree.nodes) {
    if (state.type !== "compound" || !complete(state.source)) continue;
    const initial = value(state.source, "initial");
    if (!initial) { report(state.source, "missing"); continue; }
    const target = initial.type === "ObjectExpression" ? value(initial, "target") : initial;
    const name = string(target);
    if (name !== undefined && state.knownStates && !state.children.has(name)) report(target, "invalid", { target: name });
  }
}

export function transitionTarget(context, tree, report) {
  for (const state of tree.nodes) for (const transition of transitions(state.source)) for (const target of targets(transition.node)) {
    const name = string(target);
    if (name !== undefined && resolveTarget(tree, state, name) === false) report(target, "invalid", { target: name });
  }
}

export function uniqueStateId(context, tree, report) {
  for (const [id, states] of tree.ids) if (states.length > 1) {
    for (const state of states.slice(1)) report(value(state.source, "id") ?? state.source, "duplicate", { id });
  }
}

export function validStateConfig(context, tree, report) {
  for (const state of tree.nodes) {
    if (state.type === "final") for (const name of ["on", "after", "always"]) {
      const field = property(state.source, name);
      if (name !== "always" && complete(field?.value) && properties(field.value).length === 0) continue;
      if (field) report(field, "final", { field: name });
    }
    if (["atomic", "history", "final"].includes(state.type) && property(state.source, "onDone")) report(property(state.source, "onDone"), "onDone");
  }
}

function checkGuard(context, node, report) {
  node = unwrap(node);
  if (node?.type === "Identifier") node = initializer(context, node);
  if (["ArrowFunctionExpression", "FunctionExpression"].includes(node?.type) && node.async) report(node, "async");
}

export function synchronousGuard(context, tree, report) {
  for (const state of tree.nodes) for (const transition of transitions(state.source)) checkGuard(context, value(transition.node, "guard"), report);
}

export function implementationGuards(context, implementation, report) {
  const guards = value(implementation, "guards");
  for (const item of properties(guards)) if (key(item) !== null && property(guards, key(item)) === item) checkGuard(context, item.value, report);
}

const ROOT_V4 = {
  predictableActionArguments: "Remove this flag: v5 action arguments are predictable by default.",
  preserveActionOrder: "Remove this flag: v5 executes actions in their declared order.",
};
const TRANSITION_V4 = {
  cond: "Use guard with a synchronous predicate; update its arguments to the v5 object signature.",
  internal: "Use reenter when re-entry is required; review exit, entry and actor restart behavior before migrating.",
};

export function v5Config(context, tree, report) {
  const check = (node, names) => {
    for (const [name, replacement] of Object.entries(names)) {
      const field = property(node, name);
      if (field) report(field, "obsolete", { field: name, replacement });
    }
  };
  if (tree.root) check(tree.root.source, ROOT_V4);
  for (const state of tree.nodes) {
    for (const transition of transitions(state.source)) check(transition.node, TRANSITION_V4);
    const eventless = property(value(state.source, "on"), "");
    if (eventless) report(eventless, "eventless");
    const invoke = value(state.source, "invoke");
    for (const actor of invoke?.type === "ArrayExpression" ? invoke.elements : [invoke]) check(actor, { autoForward: "Forward the required events explicitly with sendTo to the intended actor." });
  }
}

export function noEventlessLoop(context, tree, report) {
  for (const state of tree.nodes) {
    if (state.type !== "atomic") continue;
    const always = value(state.source, "always");
    const first = unwrap(always?.type === "ArrayExpression" ? always.elements[0] : always);
    if (!first) continue;
    if (first.type === "ObjectExpression" && (!complete(first) || property(first, "guard"))) continue;
    const targetList = targets(first);
    if (first.type === "ObjectExpression" && !property(first, "target")) report(first, "loop");
    else if (targetList.length === 1 && string(targetList[0]) !== undefined && resolveTarget(tree, state, string(targetList[0])) === state) report(first, "loop");
  }
}
