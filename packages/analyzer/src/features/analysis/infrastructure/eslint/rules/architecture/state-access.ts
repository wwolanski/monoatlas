import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { bindingName, childNodes, propertyName, stateContext, unwrap, variableFor } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { State, Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { Origin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import { stateWrappers } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-wrappers.js";
import type { Context, Listeners, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateDirectStateSelectorUse, evaluateStateDependency, evaluateStateWrite, evaluateStateSelectorUse, workflowBindingConflict } from "#src/features/architecture/index.js";
import { stateAccessRules } from "#src/features/rules/index.js";

const messages: Record<string, string> = {
  binding: 'This UI module imports the "{{module}}" state implementation directly while separate hooks are selected. Read snapshots and invoke named actions through that state owner’s UI binding; composition may still construct the store.',
  reverse: "State definitions must not import their UI bindings. Keep the store independent and let the binding subscribe to it.",
  write: 'The "{{module}}" contract exposes writes through named actions. Implement this raw {{api}} operation in a named action inside the owning store or its selected actions directory, and call that action from consumers, including composition.',
  runtime: 'This UI module imports the "{{module}}" state runtime outside its selected access boundary. Read state through its owning UI binding when hooks are selected; composition owns instance wiring.',
  owner: 'This "{{module}}" binding imports state owned by "{{target}}" in scope "{{feature}}". Keep each state binding connected to its own scope and state owner. Combine independently owned state in composition or a general UI hook using their public bindings.',
  selector: 'This "{{module}}" binding has separate selectors configured. Pass a named snapshot selector from {{path}} to useStore instead of defining the projection here or importing it from the store. Context, store types and named actions keep their own roles; action-only hooks do not need a dummy selector import.',
  directSelector: 'This direct "{{module}}" subscription has separate selectors configured. Pass a named snapshot selector from {{path}} to useStore.',
};

function accessRule(requirement: string, definition: (typeof stateAccessRules)[keyof typeof stateAccessRules]): Rule {
  return {
    meta: {
      type: "problem", schema: [],
      docs: { description: definition.summary },
      messages: { [requirement]: messages[requirement] },
    },
    create(context) {
      const state = stateContext(context);
      if (!state) return {};
      const observation = beginRuleObservation(context, { ruleId: definition.code, executor: definition.executors[0] });
      const listeners = sharedRulePass(context, "state-access", (dispatch) => accessPass(context, state, dispatch),
        (kind: string, node: Node, data: Record<string, string>) => {
          if (kind === requirement) context.report({ node, messageId: kind, data });
          if (kind === `?${requirement}`) observation.uncertain(data.reason);
        });
      return { ...listeners, "Program:exit": () => observation.complete() };
    },
  };
}

function accessPass(context: Context, state: State, report: (kind: string, node: Node, data: Record<string, string>) => void): Listeners {
  const imports = stateImports(context, state, { contextStores: true });
  const policy = state.policy;
  const selectorBoundary = policy?.responsibility === "binding" && policy.engine === "zustand"
    ? state.reference.nodes.find((node) => node.module === policy.module && node.stateRole === "selector") : null;
  function packageCall(node: Node, packageName: string, exportName: string) {
    return imports.origins(node).some((origin) => origin.package === packageName &&
      (origin.name === exportName && !origin.trail?.length ||
        ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === exportName));
  }
  const { wrapper, forwardingCalls } = stateWrappers(context, state, imports, state.reference.nodes.some((node) => node.stateRole === "selector"));
  function selectedSnapshot(input: Input, target: NonNullable<State["node"]>): boolean | undefined {
    const node = unwrap(input);
    if (node?.type === AST_NODE_TYPES.CallExpression && ["zustand/react/shallow", "zustand/shallow"].some((source) => packageCall(node.callee, source, "useShallow"))) {
      return selectedSnapshot(node.arguments[0], target);
    }
    if ((node?.type === AST_NODE_TYPES.ArrowFunctionExpression || node?.type === AST_NODE_TYPES.FunctionExpression) &&
      node.params.length === 1 && node.params[0].type === AST_NODE_TYPES.Identifier) {
      const body = node.body.type === AST_NODE_TYPES.BlockStatement && node.body.body.length === 1 && node.body.body[0].type === AST_NODE_TYPES.ReturnStatement
        ? unwrap(node.body.body[0].argument) : unwrap(node.body);
      const snapshot = variableFor(node.params[0], context);
      if (snapshot && body?.type === AST_NODE_TYPES.CallExpression && body.arguments[0]?.type === AST_NODE_TYPES.Identifier &&
        variableFor(body.arguments[0], context) === snapshot) {
        function readsSnapshot(candidate: Node): boolean {
          return candidate.type === AST_NODE_TYPES.Identifier && variableFor(candidate, context) === snapshot ||
            [...childNodes(candidate)].some(readsSnapshot);
        }
        if (!body.arguments.slice(1).some(readsSnapshot)) return selectedSnapshot(body.callee, target);
      }
    }
    const targets = imports.origins(node).flatMap((origin) => origin.file ? [state.nodeFor(origin.file)] : []);
    const ownsSelector = (candidate: ReturnType<State["nodeFor"]>) => candidate?.owner === target.owner &&
      candidate?.statePolicy?.responsibility === "selector" && candidate.statePolicy.module === target.statePolicy?.module;
    if (!targets.some((candidate) => candidate?.statePolicy)) {
      return node?.type === AST_NODE_TYPES.Identifier || node?.type === AST_NODE_TYPES.MemberExpression || node?.type === AST_NODE_TYPES.CallExpression ? undefined : false;
    }
    return targets.some(ownsSelector) && !targets.some((candidate) => candidate?.statePolicy && !ownsSelector(candidate));
  }
  function rawWrite(node: Node, name: string | null, origins: Origin[]) {
    for (const origin of origins) {
      if (!origin.file) continue;
      const trail = [...(origin.trail ?? [])];
      // Namespace.store and factory() identify the store, but getState()
      // returns a snapshot: a nested action named setState is not the raw API.
      if (origin.name === "*" && !origin.contextStore) {
        if (!trail.length || !trail.shift()) continue;
      }
      if (trail.length && !(trail.length === 1 && trail[0] === "()")) continue;
      const target = state.nodeFor(origin.file);
      const policy = target?.statePolicy;
      const storeAccess = policy?.responsibility === "store" || origin.contextStore && policy?.responsibility === "runtime";
      if (!name || !storeAccess || evaluateStateWrite(state.node, target, name).permission !== "forbidden") continue;
      report("write", node, { module: policy.module, api: name }); return;
    }
  }
  function destructure(pattern: Node, origins: Origin[]) {
    if (pattern?.type !== AST_NODE_TYPES.ObjectPattern) return;
    for (const property of pattern.properties) {
      if (property.type !== AST_NODE_TYPES.Property) continue;
      const name = bindingName(property);
      rawWrite(property, name, origins);
      destructure(property.value, origins.map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), name] })));
    }
  }
  const dependencies = imports.visitors((origins, node) => {
    if (state.settings.portableScopes && policy && origins.some((origin) => workflowBindingConflict(policy, origin, state.apis))) {
      report("reverse", node, { module: policy.module });
      return;
    }
    for (const origin of origins) {
      if (!origin.file) continue;
      const target = state.nodeFor(origin.file);
      for (const requirement of ["owner", "reverse", "binding", "runtime"] as const) {
        const { violation } = evaluateStateDependency(state.node, target, requirement);
        if (!violation || !target?.statePolicy || violation === "owner" && !state.policy) continue;
        const policy = target.statePolicy;
        const data: Record<string, string> = violation === "owner" && state.policy ? { module: state.policy.module, target: policy.module, feature: target.owner }
          : { module: policy.module };
        report(violation, node, data);
      }
      if (target?.statePolicy) return;
    }
  });
  return {
    ...dependencies,
    CallExpression(node) {
      dependencies.CallExpression?.(node);
      if (forwardingCalls.has(node)) return;
      const direct = ["zustand", "zustand/react"].some((source) => packageCall(node.callee, source, "useStore"));
      const wrapped = direct ? null : wrapper(node.callee);
      const target = direct ? imports.uniqueStateTarget(node.arguments[0]) : wrapped?.target;
      if (!target) {
        if (direct && policy?.responsibility === "binding" && selectorBoundary) report("?selector", node, { reason: "The subscribed state origin is unresolved or ambiguous." });
        if (direct && state.node && ["ui", "composition"].includes(state.node.role) && state.reference.nodes.some((entry) => entry.statePolicy?.engine === "zustand" && entry.statePolicy.binding === "direct" && entry.statePolicy.selectors === "directory")) {
          report("?directSelector", node, { reason: "The subscribed state origin is unresolved or ambiguous." });
        }
        return;
      }
      const selector = node.arguments[direct ? 1 : wrapped?.parameter ?? -1];
      const selected = selectedSnapshot(selector, target);
      const actualBoundary = state.reference.nodes.find((entry) => entry.owner === target.owner && entry.module === target.statePolicy?.module && entry.stateRole === "selector");
      const boundary = wrapped ? actualBoundary : selectorBoundary;
      const selectorEffect = evaluateStateSelectorUse(state.node, target, { separated: !!boundary, ownSelector: selected, forwarded: !!wrapped });
      if (boundary && selectorEffect.permission === "conditional") {
        report("?selector", selector ?? node, { reason: "The selector's state owner could not be resolved." });
      }
      if (boundary && target.statePolicy && selectorEffect.permission === "forbidden") {
        report("selector", selector ?? node, { module: target.statePolicy.module, path: boundary.path });
      }
      if (selected === undefined && actualBoundary && evaluateDirectStateSelectorUse(state.node, target).permission === "conditional") {
        report("?directSelector", selector ?? node, { reason: "The selector's state owner could not be resolved." });
      }
      if (actualBoundary && target.statePolicy && evaluateDirectStateSelectorUse(state.node, target, selected).permission === "forbidden") {
        report("directSelector", selector ?? node, { module: target.statePolicy.module, path: actualBoundary.path });
      }
    },
    MemberExpression(node) {
      const name = propertyName(node);
      if (!name) return;
      rawWrite(node, name, imports.origins(node.object));
    },
    VariableDeclarator: (node) => destructure(node.id, imports.origins(node.init)),
    AssignmentExpression: (node) => destructure(node.left, imports.origins(node.right)),
  };
}

export const accessRules = Object.fromEntries(Object.entries(stateAccessRules).map(([requirement, definition]) => [
  definition.code.toLowerCase(), accessRule(requirement, definition),
]));
