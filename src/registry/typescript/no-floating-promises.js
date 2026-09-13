import { defineMessage } from "../define-message.js";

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
      kind: "eslint-plugin",
      plugin: "@typescript-eslint",
      rule: "@typescript-eslint/no-floating-promises",
    },
  ],
});
