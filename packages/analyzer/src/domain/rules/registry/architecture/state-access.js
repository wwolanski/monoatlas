import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateAccess = defineMessage({
  code: "ARCH-030",
  summary: "State consumers must respect owner, binding, selector, runtime and write boundaries.",
  reason: "Value imports in state bindings belong to one repository or feature scope and state owner; type-only dependencies remain outside these runtime controls. Separate selector layouts require recognized Zustand useStore subscriptions inside managed bindings to use selectors from that owner's selector boundary; named actions keep recognized raw writes in the store. Arbitrary wrapper and React helper semantics require review.",
  configuration: {
    architecture: { status: "declared", effects: ["client-state-binding", "client-state-writes", "client-state-selectors", "ui-state-binding", "ui-state-writes", "ui-state-selectors", "global-state-binding", "global-state-writes", "global-state-selectors"], reason: "This rule consumes the actual state owner and its selected responsibility contract." },
    inputs: [
      { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the feature store engine used to resolve target APIs and state roles." },
      { path: "architecture.features.<feature>.decisions.state-binding", role: "binding-strategy", description: "Selects direct or hook-based bindings for the feature store." },
      { path: "architecture.features.<feature>.decisions.state-access", role: "write-strategy", description: "Selects action-based or direct writes for the feature store." },
      { path: "architecture.features.<feature>.decisions.state-selectors", role: "selector-layout", description: "Selects where feature store selectors are owned when the state contract uses a separate selector boundary." },
      { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine for feature consumers." },
      { path: "architecture.features.<feature>.decisions.ui-state-binding", role: "binding-strategy", description: "Selects direct or hook-based bindings for UI state consumers." },
      { path: "architecture.features.<feature>.decisions.ui-state-access", role: "write-strategy", description: "Selects action-based or direct writes for UI state consumers." },
      { path: "architecture.features.<feature>.decisions.ui-state-selectors", role: "selector-layout", description: "Selects where UI state selectors are owned when a separate selector boundary is configured." },
      { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine." },
      { path: "architecture.decisions.global-state-binding", role: "binding-strategy", description: "Selects direct or hook-based bindings for repository global state." },
      { path: "architecture.decisions.global-state-access", role: "write-strategy", description: "Selects action-based or direct writes for repository global state." },
      { path: "architecture.decisions.global-state-selectors", role: "selector-layout", description: "Selects where repository global state selectors are owned when a separate selector boundary is configured." },
      { path: "resolved statePolicy, stateRole, owner, and module", role: "state-contract", description: "Resolved target identity determines which owner's policy applies; unknown targets and wrappers remain unresolved." },
      { path: "recognized imports and symbols", role: "checker-facts", description: "Recognized import origins and state API symbols constrain the static result; unrecognized wrappers are not assigned another owner's policy." },
    ],
  },
  fix: "Consume shared state through its owning UI binding and named actions. With separate selectors, pass the owner's named selector to useStore; React bindings should use that boundary for derived reads too. Keep context and type imports where they belong, without dummy imports. Mount providers from composition.",
  capability: "architecture.state.access",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-access", file: "src/infrastructure/eslint/rules/architecture/state-access.js" }],
});
