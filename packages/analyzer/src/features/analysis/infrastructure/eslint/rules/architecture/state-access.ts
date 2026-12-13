import { AST_NODE_TYPES } from "@typescript-eslint/utils";

import { beginRuleObservation } from "#src/features/analysis/infrastructure/eslint/execution-observation.js";
import { sharedRulePass } from "#src/features/analysis/infrastructure/eslint/rules/architecture/shared-rule-pass.js";
import { bindingName, propertyName, stateContext, unwrap } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.js";
import type { State, Input } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-context.types.js";
import { stateImports } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.js";
import type { Origin } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-imports.types.js";
import type { Context, Listeners, Node, Rule } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";
import { evaluateStateDependency, evaluateStateWrite, evaluateStateSelectorUse, workflowBindingConflict } from "#src/features/architecture/index.js";
import { stateAccessRules as definitions } from "#src/features/rules/index.js";

const messages: Record<string, string> = {
  binding: 'This UI module imports the "{{module}}" state implementation directly while separate hooks are selected. Read snapshots and invoke named actions through that state owner’s UI binding; composition may still construct the store.',
  reverse: "State definitions must not import their UI bindings. Keep the store independent and let the binding subscribe to it.",
  write: 'The "{{module}}" contract exposes writes through named actions. Implement this raw {{api}} operation in a named action inside the owning store or its selected actions directory, and call that action from consumers, including composition.',
  runtime: 'This UI module imports the "{{module}}" state runtime outside its selected access boundary. Read state through its owning UI binding when hooks are selected; composition owns instance wiring.',
  owner: 'This "{{module}}" binding imports state owned by "{{target}}" in scope "{{feature}}". Keep each state binding connected to its own scope and state owner. Combine independently owned state in composition or a general UI hook using their public bindings.',
  selector: 'This "{{module}}" binding has separate selectors configured. Pass a named snapshot selector from {{path}} to useStore instead of defining the projection here or importing it from the store. Context, store types and named actions keep their own roles; action-only hooks do not need a dummy selector import.',
};

function accessRule(requirement: string, definition: (typeof definitions)[keyof typeof definitions]): Rule {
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
  function selectedSnapshot(input: Input): boolean {
    const node = unwrap(input);
    if (node?.type === AST_NODE_TYPES.CallExpression && ["zustand/react/shallow", "zustand/shallow"].some((source) => packageCall(node.callee, source, "useShallow"))) {
      return selectedSnapshot(node.arguments[0]);
    }
    const targets = imports.origins(node).flatMap((origin) => origin.file ? [state.nodeFor(origin.file)] : []);
    const ownsSelector = (target: ReturnType<State["nodeFor"]>) => target?.owner === state.node?.owner &&
      target?.statePolicy?.responsibility === "selector" && target.statePolicy.module === policy?.module;
    return targets.some(ownsSelector) && !targets.some((target) => target?.statePolicy && !ownsSelector(target));
  }
  function rawWrite(node: Node, name: string | null, origins: Origin[]) {
    for (const origin of origins) {
      if (!origin.file) continue;
      const trail = [...(origin.trail ?? [])];
      // Namespace.store and factory() identify the store, but getState()
      // returns a snapshot: a nested action named setState is not the raw API.
      if (origin.name === "*") {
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
      if (!policy || !selectorBoundary || !["zustand", "zustand/react"].some((source) => packageCall(node.callee, source, "useStore"))) return;
      const target = imports.uniqueStateTarget(node.arguments[0]);
      if (!target) return;
      if (evaluateStateSelectorUse(state.node, target, { separated: true,
        ownSelector: selectedSnapshot(node.arguments[1]) }).permission !== "forbidden") return;
      report("selector", node, { module: policy.module, path: selectorBoundary.path });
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

export const accessRules = Object.fromEntries(Object.entries(definitions).map(([requirement, definition]) => [
  definition.code.toLowerCase(), accessRule(requirement, definition),
]));
