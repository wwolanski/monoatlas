import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const duplicateExports = defineMessage({
  code: "DEAD-005",
  summary: "Knip reports duplicate exports.",
  reason:
    "The same export is exposed more than once in the static project graph.",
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
