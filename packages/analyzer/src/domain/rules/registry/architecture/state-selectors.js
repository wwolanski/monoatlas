import { defineMessage } from "#src/domain/rules/registry/define-message.js";

const configuration = {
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
};

export const selectorRuntimeDependencies = defineMessage({
  code: "BOUNDARY-031",
  subject: "dependency-edge",
  summary: "Separated selectors must not import state runtimes, store values, actions or UI bindings.",
  reason: "Selectors receive snapshots from their callers; runtime dependencies couple projections to state lifecycle and UI consumption.",
  fix: "Accept a snapshot argument and import only its types. Subscribe and invoke actions in the owning UI binding or component.",
  configuration,
  capability: "architecture.state.selectors.runtime",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/selector-runtime-dependencies", messageIds: ["runtime"], file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
});

export const selectorExternalEffects = defineMessage({
  code: "PURITY-001",
  subject: "external-effect",
  summary: "Recognized transformations must not perform recognized external effects.",
  reason: "A transformation derives a result from its input; external effects make that result depend on execution timing and the environment.",
  fix: "Return derived values and perform effects through application operations and infrastructure adapters.",
  configuration,
  capability: "architecture.state.selectors.effect",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/selector-external-effects", messageIds: ["effect"], file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
});

export const selectorInputMutation = defineMessage({
  code: "PURITY-002",
  subject: "input-write",
  summary: "Recognized transformations must not mutate their input.",
  reason: "Input mutation changes the snapshot owned by the caller and makes repeated transformations unpredictable.",
  fix: "Return a derived value without changing the input. Put state transitions in named actions of the owning store.",
  configuration,
  capability: "architecture.state.selectors.mutation",
  certainty: "deterministic",
  tags: ["architecture", "state", "selectors"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/selector-input-mutation", messageIds: ["mutation"], file: "src/infrastructure/eslint/rules/architecture/state-selectors.js" }],
});
