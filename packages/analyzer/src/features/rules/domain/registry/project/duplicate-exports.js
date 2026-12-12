import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const duplicateExports = defineMessage({
  code: "DEAD-005",
  summary: "A file must not export the same symbol under multiple names.",
  diagnosticSummary: "Knip reports duplicate exports.",
  reason:
    "Knip found multiple names for the same binding in one source file. Duplicate aliases can make it unclear which name consumers should use.",
  fix: "Keep one export name and update consumers to use it.",
  capability: "project.exports.duplicates",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "duplicates",
    },
  ],
});
