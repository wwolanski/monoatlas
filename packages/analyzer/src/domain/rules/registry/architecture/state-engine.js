import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateEngine = defineMessage({
  code: "ARCH-028",
  summary: "State definitions and native runtimes must follow their selected engine contract.",
  reason: "Pure reducers, native state creation, React subscriptions, actor lifecycle and remote cache have separate responsibilities. Global definitions also reject recognized value dependencies on features, UI and application wiring.",
  configuration: {
    architecture: { status: "declared", effects: ["client-state-engine", "ui-state-engine", "workflow-state-engine", "global-state-engine"], reason: "This rule consumes the actual state owner and its selected responsibility contract." },
    inputs: [
      { path: "architecture.features.<feature>.decisions.state-engine", role: "engine-selection", description: "Selects the feature store engine checked against resolved store and runtime roles." },
      { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "engine-selection", description: "Selects the UI state binding engine checked for feature consumers." },
      { path: "architecture.features.<feature>.decisions.workflow-engine", role: "engine-selection", description: "Selects the workflow engine checked against workflow state roles." },
      { path: "architecture.decisions.global-state-engine", role: "engine-selection", description: "Selects the repository global state engine checked against global store roles." },
      { path: "resolved statePolicy.engine/status", role: "state-contract", description: "The resolved owner node identifies the selected engine and whether its integration is contract-only or runtime-backed." },
      { path: "recognized imports and symbols", role: "checker-facts", description: "Resolved package/API identities determine which runtime and state definitions the checker can classify." },
    ],
  },
  fix: "Keep pure reducers in the store boundary, create native React state in its runtime, consume state through the selected UI binding, and keep remote cache in infrastructure.",
  capability: "architecture.state.engine",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-engine", file: "src/infrastructure/eslint/rules/architecture/state-engine.js" }],
});
