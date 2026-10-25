import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const duplicateExports = defineMessage({
  code: "DEAD-005",
  summary: "Knip reports duplicate exports.",
  reason:
    "Knip found the same named export exposed through multiple reachable public paths. This can make the package API ambiguous or redundant.",
  fix: "Choose one public path for the export and remove or rename the duplicate re-export, keeping any intentionally distinct API names explicit.",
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
