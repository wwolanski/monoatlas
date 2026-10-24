import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const noMisusedPromises = defineMessage({
  code: "TYPESCRIPT-002",
  summary: "Promises must not be used where a non-Promise value is expected.",
  capability: "code.async.no-misused-promises",
  certainty: "static-approximation",
  provider: "typescript-eslint",
  tags: ["typescript", "type-aware"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "typescript-eslint",
      integration: "eslint-plugin",
      rule: "@typescript-eslint/no-misused-promises",
    },
  ],
});
