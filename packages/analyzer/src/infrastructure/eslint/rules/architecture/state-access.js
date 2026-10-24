import { propertyName, stateContext, unwrap } from "#src/infrastructure/eslint/rules/architecture/state-context.js";
import { stateImports } from "#src/infrastructure/eslint/rules/architecture/state-imports.js";

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Enforce selected state consumption boundaries and recognized raw writes outside the owning store." },
    messages: {
      binding: 'This UI module imports the "{{module}}" state implementation directly while separate hooks are selected. Read snapshots and invoke named actions through that state owner’s UI binding; composition may still construct the store.',
      reverse: "State definitions must not import their UI bindings. Keep the store independent and let the binding subscribe to it.",
      write: 'The "{{module}}" contract exposes writes through named actions. Implement this raw {{api}} operation in a named action inside the owning store or its selected actions directory, and call that action from consumers, including composition.',
      runtime: 'This UI module imports the "{{module}}" state runtime outside its selected access boundary. Read state through its owning UI binding when hooks are selected; composition owns instance wiring.',
      owner: 'This "{{module}}" binding imports state owned by "{{target}}" in scope "{{feature}}". Keep each state binding connected to its own scope and state owner. Combine independently owned state in composition or a general UI hook using their public bindings.',
      selector: 'This "{{module}}" binding has separate selectors configured. Pass a named snapshot selector from {{path}} to useStore instead of defining the projection here or importing it from the store. Context, store types and named actions keep their own roles; action-only hooks do not need a dummy selector import.',
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state) return {};
    const imports = stateImports(context, state, { contextStores: true });
    const selectorBoundary = state.policy?.responsibility === "binding" && state.policy.engine === "zustand"
      ? state.reference.nodes.find((node) => node.module === state.policy.module && node.stateRole === "selector") : null;
    function packageCall(node, packageName, exportName) {
      return imports.origins(node).some((origin) => origin.package === packageName &&
        (origin.name === exportName && !origin.trail?.length ||
          ["*", "default"].includes(origin.name) && origin.trail?.length === 1 && origin.trail[0] === exportName));
    }
    function selectedSnapshot(input) {
      const node = unwrap(input);
      if (node?.type === "CallExpression" && ["zustand/react/shallow", "zustand/shallow"].some((source) => packageCall(node.callee, source, "useShallow"))) {
        return selectedSnapshot(node.arguments[0]);
      }
      const targets = imports.origins(node).filter((origin) => origin.file).map((origin) => state.nodeFor(origin.file));
      const ownsSelector = (target) => target?.owner === state.node.owner &&
        target?.statePolicy?.module === state.policy.module && target.statePolicy.responsibility === "selector";
      return targets.some(ownsSelector) && !targets.some((target) => target?.statePolicy && !ownsSelector(target));
    }
    const sameStore = (target) => state.node?.owner === target?.owner && state.policy?.module === target?.statePolicy?.module && ["store", "action"].includes(state.policy?.responsibility);
    function rawWrite(node, name, origins) {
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
        if (!storeAccess || policy.writes !== "actions" || sameStore(target) || !state.engines[policy.engine]?.rawWrites.includes(name)) continue;
        context.report({ node, messageId: "write", data: { module: policy.module, api: name } }); return;
      }
    }
    function destructure(pattern, origins) {
      if (pattern?.type !== "ObjectPattern") return;
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const name = property.computed ? property.key.value : property.key.name ?? property.key.value;
        rawWrite(property, name, origins);
        destructure(property.value, origins.map((origin) => ({ ...origin, trail: [...(origin.trail ?? []), name] })));
      }
    }
    function canReadNativeState(target) {
      const policy = target?.statePolicy;
      const composition = state.node?.role === "composition" || state.node?.owner === "repository" && state.node?.role === "entrypoint";
      if (policy?.responsibility === "runtime") {
        if (composition) return true;
        if (policy.engine === "zustand" && policy.binding === "direct" && state.node?.role === "ui" && state.node.owner === target.owner &&
            !["store", "action", "selector"].includes(state.policy?.responsibility)) return true;
        return ["binding", "runtime"].includes(state.policy?.responsibility) &&
          state.node?.owner === target.owner && state.policy?.module === policy.module;
      }
      if (["store", "action"].includes(policy?.responsibility) && policy.engine === "react") {
        if (composition) return true;
        return ["store", "action", "binding", "runtime"].includes(state.policy?.responsibility) &&
          state.node?.owner === target.owner && state.policy?.module === policy.module;
      }
      return null;
    }
    const dependencies = imports.visitors((origins, node) => {
        for (const origin of origins) {
          if (!origin.file) continue;
          const target = state.nodeFor(origin.file);
          const policy = target?.statePolicy;
          if (state.policy?.responsibility === "binding" && policy &&
              (state.node.owner !== target.owner || state.policy.module !== policy.module)) {
            context.report({ node, messageId: "owner", data: { module: state.policy.module, target: policy.module, feature: target.owner } }); return;
          }
          if (policy?.responsibility === "binding" && ["store", "action", "workflow"].includes(state.policy?.responsibility)) {
            context.report({ node, messageId: "reverse" }); return;
          }
          if (canReadNativeState(target) === false) {
            context.report({ node, messageId: "runtime", data: { module: policy.module } }); return;
          }
          if (["store", "action"].includes(policy?.responsibility) && ["react", "zustand"].includes(policy.engine) &&
              state.policy?.responsibility === "runtime" && state.node?.owner === target.owner &&
              state.policy?.module === policy.module) continue;
          if (!["store", "action"].includes(policy?.responsibility) || policy.binding !== "hooks" || state.node?.role !== "ui" || sameStore(target)) continue;
          if (state.node.owner === target.owner && state.policy?.module === policy.module && state.policy?.responsibility === "binding") continue;
          // Selectors' type-only imports were filtered earlier; value imports fail too.
          context.report({ node, messageId: "binding", data: { module: policy.module } }); return;
        }
      });
    return {
      ...dependencies,
      CallExpression(node) {
        dependencies.CallExpression(node);
        if (!selectorBoundary || !["zustand", "zustand/react"].some((source) => packageCall(node.callee, source, "useStore"))) return;
        if (selectedSnapshot(node.arguments[1])) return;
        context.report({ node, messageId: "selector", data: { module: state.policy.module, path: selectorBoundary.path } });
      },
      MemberExpression(node) {
        const name = propertyName(node);
        if (!name) return;
        rawWrite(node, name, imports.origins(node.object));
      },
      VariableDeclarator: (node) => destructure(node.id, imports.origins(node.init)),
      AssignmentExpression: (node) => destructure(node.left, imports.origins(node.right)),
    };
  },
};
