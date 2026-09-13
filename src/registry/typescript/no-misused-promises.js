import { defineMessage } from "../define-message.js";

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
      kind: "eslint-plugin",
      plugin: "@typescript-eslint",
      rule: "@typescript-eslint/no-misused-promises",
    },
  ],
});
