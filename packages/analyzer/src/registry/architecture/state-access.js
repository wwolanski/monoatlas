import { defineMessage } from "#src/registry/define-message.js";

export const stateAccess = defineMessage({
  code: "ARCH-030",
  summary: "State consumers must respect selected binding and write boundaries.",
  reason: "Separate bindings centralize subscriptions, while named actions keep recognized raw writes inside the owning store.",
  fix: "Consume state through its selected UI binding and named actions. Keep store definitions independent of bindings and construct instances in composition.",
  capability: "architecture.state.access",
  certainty: "deterministic",
  tags: ["architecture", "state"],
  executors: [{ provider: "repoatlas", integration: "custom-eslint-rule", rule: "local/state-access", file: "src/eslint-rules/architecture/state-access.js" }],
});
