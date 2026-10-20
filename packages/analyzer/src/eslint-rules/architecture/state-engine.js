import { stateContext } from "#src/eslint-rules/architecture/state-context.js";
import { stateImports } from "#src/eslint-rules/architecture/state-imports.js";

function apiDefinitions(origin, apis) {
  return apis.filter((api) => origin.package &&
    (origin.package === api.package || origin.package.startsWith(`${api.package}/`)) &&
    (!api.names || (origin.package === api.package && (origin.name === "*" || origin.name === "default" || api.names.includes(origin.name)))));
}

export default {
  meta: {
    type: "problem", schema: [],
    docs: { description: "Keep state definitions independent of UI and consistent with their selected engine contract." },
    messages: {
      api: 'The {{responsibility}} boundary uses the "{{engine}}" state contract, but imports {{api}}. {{fix}} Keep state helpers and types here without requiring every file to create a store.',
    },
  },
  create(context) {
    const state = stateContext(context);
    if (!state || !["store", "workflow", "binding"].includes(state.policy?.responsibility)) return {};
    const binding = state.policy.responsibility === "binding";
    return stateImports(context, state).visitors((origins, node) => {
      const conflict = origins.flatMap((origin) => apiDefinitions(origin, state.apis).map((api) => ({ origin, api })))
        .find(({ api }) => binding
          ? api.kind === "remote" || api.kind === "lifecycle" || (api.engine !== "react" && state.policy.engine !== "custom" && api.engine !== state.policy.engine)
          : api.kind !== "definition" || (state.policy.engine !== "custom" && api.engine !== state.policy.engine));
      if (!conflict) return;
      const { origin, api } = conflict;
      const fix = api.kind === "binding" && !binding ? "Place React state and subscriptions in components or the selected UI binding; use framework-independent store definitions here."
        : api.kind === "lifecycle" ? "Create, start and stop actor instances in composition; keep workflow logic definitions here."
        : api.kind === "remote" ? "Keep remote cache in infrastructure and inject application contracts; store only separately owned drafts or interaction state here."
        : `Use the selected ${state.policy.engine} engine for definitions in this boundary; keep independently owned state in its declared module.`;
      context.report({ node, messageId: "api", data: { responsibility: state.policy.responsibility, engine: state.policy.engine, api: `${origin.package}:${origin.name}`, fix } });
    });
  },
};
