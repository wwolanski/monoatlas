import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const typeCheck = defineMessage({
  code: "TYPECHECK-001",
  summary: "TypeScript type checking failed.",
  capability: "code.types.valid",
  certainty: "deterministic",
  provider: "typescript",
  tags: ["typescript"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "typescript",
      integration: "library",
      rule: "tsc",
    },
  ],
});
