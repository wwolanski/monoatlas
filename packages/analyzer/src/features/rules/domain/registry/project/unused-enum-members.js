import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedEnumMembers = defineMessage({
  code: "DEAD-004",
  summary: "Exported enum members must have a consumer visible in the configured project graph.",
  diagnosticSummary: "Knip reports an unused exported enum member.",
  reason:
    "Knip found no static reference from the configured project entry points to this exported enum member. Computed access or external consumers may not be visible.",
  fix: "If the member is required, reference it through a statically visible path or configure the real project entry point; otherwise remove the member.",
  capability: "project.dead-code.enum-members",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "enumMembers",
    },
  ],
});
