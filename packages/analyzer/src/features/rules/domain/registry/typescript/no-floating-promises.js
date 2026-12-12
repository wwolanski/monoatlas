import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const noFloatingPromises = defineMessage({
  code: "TYPESCRIPT-001",
  summary: "Promises must be awaited, returned, handled, or explicitly ignored.",
  reason: "A Promise that is left unobserved can reject without a handler, and later work can run before its result is ready.",
  fix: "Await the Promise, return it to a caller that handles it, attach an explicit rejection handler, or use void only when the operation is intentionally detached and its failure is handled elsewhere.",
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
