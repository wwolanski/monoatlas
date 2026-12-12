import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const typeCheck = defineMessage({
  code: "TYPECHECK-001",
  summary: "Configured TypeScript projects must have no type or compiler-configuration diagnostics.",
  diagnosticSummary: "The configured TypeScript project has type or compiler-configuration diagnostics.",
  reason:
    "The TypeScript compiler found diagnostics while checking the configured project without emitting output. Each diagnostic includes the compiler code and location when available.",
  fix: "Resolve the reported TypeScript diagnostic in the affected source or project configuration, then rerun type checking.",
  capability: "code.types.valid",
  certainty: "deterministic",
  provider: "typescript",
  tags: ["typescript"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "typescript",
      integration: "cli",
      rule: "tsc",
    },
  ],
});
