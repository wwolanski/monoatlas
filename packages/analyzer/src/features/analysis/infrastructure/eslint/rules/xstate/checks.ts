import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import type { Context } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { complete, initializer, key, properties, property, string, targets, transitions, unwrap, value } from "#src/features/analysis/infrastructure/eslint/rules/xstate/ast.js";
import type { Input } from "#src/features/analysis/infrastructure/eslint/rules/xstate/ast.types.js";
import type { Report } from "#src/features/analysis/infrastructure/eslint/rules/xstate/checks.types.js";
import { resolveTarget } from "#src/features/analysis/infrastructure/eslint/rules/xstate/machine.js";
import type { Machine } from "#src/features/analysis/infrastructure/eslint/rules/xstate/machine.types.js";

export function initialState(context: Context, tree: Machine, report: Report): void {
  for (const state of tree.nodes) {
    if (state.type !== "compound" || !complete(state.source)) continue;
    const initial = value(state.source, "initial");
    if (!initial) { report(state.source, "missing"); continue; }
    const target = initial.type === AST_NODE_TYPES.ObjectExpression ? value(initial, "target") : initial;
    const name = string(target);
    if (target && name !== undefined && state.knownStates && !state.children.has(name)) report(target, "invalid", { target: name });
  }
}

export function transitionTarget(context: Context, tree: Machine, report: Report): void {
  for (const state of tree.nodes) for (const transition of transitions(state.source)) for (const target of targets(transition.node)) {
    const name = string(target);
    if (name !== undefined && resolveTarget(tree, state, name) === false) report(target, "invalid", { target: name });
  }
}

export function uniqueStateId(context: Context, tree: Machine, report: Report): void {
  for (const [id, states] of tree.ids) if (states.length > 1) {
    for (const state of states.slice(1)) report(value(state.source, "id") ?? state.source, "duplicate", { id });
  }
}

export function validStateConfig(context: Context, tree: Machine, report: Report): void {
  for (const state of tree.nodes) {
    if (state.type === "final") for (const name of ["on", "after", "always"]) {
      const field = property(state.source, name);
      if (name !== "always" && field && complete(field.value) && properties(field.value).length === 0) continue;
      if (field) report(field, "final", { field: name });
    }
    const onDone = property(state.source, "onDone");
    if (state.type && ["atomic", "history", "final"].includes(state.type) && onDone) report(onDone, "onDone");
  }
}

function checkGuard(context: Context, node: Input, report: Report) {
  node = unwrap(node);
  if (node?.type === AST_NODE_TYPES.Identifier) node = initializer(context, node);
  if ((node?.type === AST_NODE_TYPES.ArrowFunctionExpression || node?.type === AST_NODE_TYPES.FunctionExpression) && node.async) report(node, "async");
}

export function synchronousGuard(context: Context, tree: Machine, report: Report): void {
  for (const state of tree.nodes) for (const transition of transitions(state.source)) checkGuard(context, value(transition.node, "guard"), report);
}

export function implementationGuards(context: Context, implementation: Input, report: Report): void {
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

export function v5Config(context: Context, tree: Machine, report: Report): void {
  const check = (node: Input, names: Record<string, string>) => {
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
    for (const actor of invoke?.type === AST_NODE_TYPES.ArrayExpression ? invoke.elements : [invoke]) check(actor, { autoForward: "Forward the required events explicitly with sendTo to the intended actor." });
  }
}

export function noEventlessLoop(context: Context, tree: Machine, report: Report): void {
  for (const state of tree.nodes) {
    if (state.type !== "atomic") continue;
    const always = value(state.source, "always");
    const first = unwrap(always?.type === AST_NODE_TYPES.ArrayExpression ? always.elements[0] : always);
    if (!first) continue;
    if (first.type === AST_NODE_TYPES.ObjectExpression && (!complete(first) || property(first, "guard"))) continue;
    const targetList = targets(first);
    const name = targetList.length === 1 ? string(targetList[0]) : undefined;
    if (first.type === AST_NODE_TYPES.ObjectExpression && !property(first, "target")) report(first, "loop");
    else if (name !== undefined && resolveTarget(tree, state, name) === state) report(first, "loop");
  }
}
