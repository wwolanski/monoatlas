import { defineMessage } from "../define-message.js";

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
      kind: "provider-adapter",
      provider: "typescript",
      rule: "tsc",
    },
  ],
});
