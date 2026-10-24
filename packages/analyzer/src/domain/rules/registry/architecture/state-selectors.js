import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateSelectors = defineMessage({
  code: "ARCH-029",
  summary: "Separated selectors must project snapshots without recognized input writes or state runtime dependencies.",
  reason: "A selector receives data; subscriptions and transitions belong to bindings and store actions. Static checks cover recognized imports and direct mutations, not arbitrary helper semantics.",
  configuration: {
    architecture: { status: "declared", effects: ["client-state-selectors", "ui-state-selectors", "global-state-selectors"], reason: "This rule consumes the actual state owner and its selected responsibility contract." },
    inputs: [
      { path: "architecture.features.<feature>.decisions.state-engine", role: "engine-selection", description: "Selects the feature store engine and available state API contract." },
      { path: "architecture.features.<feature>.decisions.state-selectors", role: "selector-layout", description: "Selects the feature store selector layout used to resolve selector responsibility." },
      { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "engine-selection", description: "Selects the UI state engine used by feature consumers." },
      { path: "architecture.features.<feature>.decisions.ui-state-selectors", role: "selector-layout", description: "Selects the UI state selector layout used for feature consumers." },
      { path: "architecture.decisions.global-state-engine", role: "engine-selection", description: "Selects the repository global store engine and available state API contract." },
      { path: "architecture.decisions.global-state-selectors", role: "selector-layout", description: "Selects the repository global store selector layout." },
      { path: "resolved statePolicy and stateRole", role: "state-contract", description: "Resolved node roles identify the owner and distinguish store, selector, binding, action, and runtime responsibilities." },
      { path: "recognized imports and direct writes", role: "checker-facts", description: "The checker evaluates only recognized imports and statically visible selector mutations." },
    ],
  },
  fix: "Accept a snapshot parameter, import store types only, and return derived values. Move transitions to named store actions and effects to application operations.",
  capability: "architecture.state.selectors",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-selectors", file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
});
