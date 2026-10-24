import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unusedEnumMembers = defineMessage({
  code: "DEAD-004",
  summary: "Knip reports an unused exported enum member.",
  reason:
    "The enum member is not reached from the configured project entry points in Knip's static project graph.",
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
