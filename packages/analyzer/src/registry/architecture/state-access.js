import { defineMessage } from "#src/registry/define-message.js";

export const stateAccess = defineMessage({
  code: "ARCH-030",
  summary: "State consumers must respect selected binding, runtime and write boundaries.",
  reason: "Separate bindings centralize subscriptions and native runtimes; named actions keep recognized raw writes inside the owning store.",
  fix: "Consume shared state through its owning UI binding and named actions. Keep reducers independent of React and mount native providers from composition.",
  capability: "architecture.state.access",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-access", file: "src/eslint-rules/architecture/state-access.js" }],
});
