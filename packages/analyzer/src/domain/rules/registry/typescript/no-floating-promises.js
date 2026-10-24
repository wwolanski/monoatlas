import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const noFloatingPromises = defineMessage({
  code: "TYPESCRIPT-001",
  summary: "Promises must be awaited, returned, handled, or explicitly ignored.",
  capability: "code.async.no-floating-promises",
  certainty: "static-approximation",
  provider: "typescript-eslint",
  tags: ["typescript", "type-aware"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "typescript-eslint",
      integration: "eslint-plugin",
      rule: "@typescript-eslint/no-floating-promises",
    },
  ],
});
