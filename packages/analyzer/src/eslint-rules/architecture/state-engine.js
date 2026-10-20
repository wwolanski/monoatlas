import { stateContext } from "#src/eslint-rules/architecture/state-context.js";
import { stateImports } from "#src/eslint-rules/architecture/state-imports.js";

function apiDefinitions(origin, apis) {
  if (!origin.package) return [];
  const candidates = apis.filter((api) => origin.package === api.package || origin.package.startsWith(`${api.package}/`));
  if (candidates.length === 0) return [];
  const longestPackage = Math.max(...candidates.map((api) => api.package.length));
  const packageMatches = candidates.filter((api) => api.package.length === longestPackage);
  // A namespace/default import exposes every API from the package, so keep all
  // classifications and reject it if any of them conflict with this boundary.
  if (origin.name === "*" || origin.name === "default") return packageMatches;
  const namedMatches = packageMatches.filter((api) => api.names?.includes(origin.name));
  return namedMatches.length > 0 ? namedMatches : packageMatches.filter((api) => !api.names);
}

function runtimeConflicts(origins, state) {
  const packageOrigins = origins.filter((origin) => origin.package);
  const localOrigins = origins.filter((origin) => origin.file);
  const localNodes = localOrigins.map((origin) => state.nodeFor(origin.file));
  const sameOwner = (policy, node) => node?.owner === state.node?.owner && policy.module === state.policy?.module;
  const forbiddenLocal = localNodes.some((node) => node?.statePolicy && (!sameOwner(node.statePolicy, node) ||
    !["store", "runtime"].includes(node.statePolicy.responsibility)));

  if (packageOrigins.length > 0) {
    const forbiddenPackage = packageOrigins.some((origin) => {
      const definitions = apiDefinitions(origin, state.apis);
      return definitions.length === 0 || definitions.some((api) => api.engine !== "react" || !["binding", "lifecycle"].includes(api.kind));
    });
    return forbiddenPackage || forbiddenLocal;
  }

  // Static ESM barrels contribute neutral intermediate files as well as their
  // original export. Require a resolved owner boundary and reject any
  // intermediate that itself declares another state responsibility.
  const allowedLocal = localNodes.some((target) => {
    const policy = target?.statePolicy;
    return policy && sameOwner(policy, target) && ["store", "runtime"].includes(policy.responsibility);
  });
  return !allowedLocal || forbiddenLocal;
}

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep state definitions, native runtimes and bindings within their selected engine contracts." },
    messages: {
      api: 'The {{responsibility}} boundary uses the "{{engine}}" state contract, but imports {{api}}. {{fix}} Keep state helpers and types here without requiring every file to create a store.',
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state || !["store", "workflow", "binding", "runtime"].includes(state.policy?.responsibility)) return {};
    const binding = state.policy.responsibility === "binding";
    const runtime = state.policy.responsibility === "runtime";
    return stateImports(context, state).visitors((origins, node) => {
      if (runtime) {
        if (!runtimeConflicts(origins, state)) return;
        const conflict = origins.find((origin) => origin.package) ?? origins.find((origin) => origin.file);
        const api = conflict?.package ? `${conflict.package}:${conflict.name}` : conflict?.file ?? "unresolved module";
        context.report({ node, messageId: "api", data: {
          responsibility: "runtime", engine: state.policy.engine,
          api, fix: "Keep native state creation in this runtime boundary. Import only its own pure reducer and React state APIs; expose consumption through the selected binding.",
        } });
        return;
      }
      const conflict = origins.flatMap((origin) => apiDefinitions(origin, state.apis).map((api) => ({ origin, api })))
        .find(({ api }) => binding
          ? api.kind === "remote" || api.kind === "lifecycle" || api.kind === "definition" || (api.engine !== "react" && state.policy.engine !== "custom" && api.engine !== state.policy.engine)
          : api.kind !== "definition" || (state.policy.engine !== "custom" && api.engine !== state.policy.engine));
      if (!conflict) return;
      const { origin, api } = conflict;
      const fix = api.kind === "lifecycle" && binding && api.engine === "react" ? "Create shared React state in the selected runtime boundary and consume it through this binding; keep local component state in components or general UI hooks."
        : api.kind === "lifecycle" && binding && api.engine === "zustand" ? "Define the store in the owning state model and consume it with the selected useStore binding."
        : api.kind === "lifecycle" && binding && api.engine === "xstate" ? "Keep actor lifecycle in composition and consume workflow state through its selected binding."
        : api.kind === "lifecycle" && !binding && api.engine === "react" ? "Keep shared React state creation in the native runtime; local component state belongs in components or general UI hooks."
        : api.kind === "lifecycle" && !binding && api.engine === "zustand" ? "Use Zustand's createStore in the state model and consume it with the selected useStore binding."
        : api.kind === "definition" && binding ? "Keep store creation in the owning store boundary and consume its state through this binding."
        : api.kind === "binding" && !binding ? "Place React state and subscriptions in components or the selected UI binding; use framework-independent store definitions here."
        : api.kind === "lifecycle" ? "Create, start and stop actor instances in composition; keep workflow logic definitions here."
        : api.kind === "remote" ? "Keep remote cache in infrastructure and inject application contracts; store only separately owned drafts or interaction state here."
        : `Use the selected ${state.policy.engine} engine for definitions in this boundary; keep independently owned state in its declared module.`;
      context.report({ node, messageId: "api", data: { responsibility: state.policy.responsibility, engine: state.policy.engine, api: `${origin.package}:${origin.name}`, fix } });
    });
  },
};
