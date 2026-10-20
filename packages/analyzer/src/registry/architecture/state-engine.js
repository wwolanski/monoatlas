import { defineMessage } from "#src/registry/define-message.js";

export const stateEngine = defineMessage({
  code: "ARCH-028",
  summary: "State definitions must follow their selected engine contract.",
  reason: "Store definitions and workflow logic have different responsibilities from React subscriptions, actor lifecycle and remote cache.",
  fix: "Use the selected framework-independent engine in the state boundary. Keep React bindings in UI, actor lifecycle in composition and remote cache in infrastructure.",
  capability: "architecture.state.engine",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-engine", file: "src/eslint-rules/architecture/state-engine.js" }],
});
