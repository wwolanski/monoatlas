import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedFiles = defineMessage({
  code: "DEAD-001",
  summary: "Source files must be reachable from a configured entry point.",
  diagnosticSummary: "Knip reports an unused file.",
  reason:
    "Knip could not reach this file from the configured project entry points using its static analysis. Runtime loading, generated entry points or external consumers may not be represented in that graph.",
  fix: "If the file is required, add its real entry point or consumer to the project configuration Knip uses; otherwise remove the file.",
  capability: "project.dead-code.files",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "files",
    },
  ],
});
