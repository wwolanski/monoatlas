import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const stateEngine = defineMessage({
  code: "ARCH-028",
  summary: "State definitions and native runtimes must follow their selected engine contract.",
  reason: "Pure reducers, native state creation, React subscriptions, actor lifecycle and remote cache have separate responsibilities. Global definitions also reject recognized value dependencies on features, UI and application wiring.",
  fix: "Keep pure reducers in the store boundary, create native React state in its runtime, consume state through the selected UI binding, and keep remote cache in infrastructure.",
  capability: "architecture.state.engine",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-engine", file: "src/infrastructure/eslint/rules/architecture/state-engine.js" }],
});
