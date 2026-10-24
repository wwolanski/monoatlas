import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unresolvedImports = defineMessage({
  code: "DEPS-004",
  summary: "Knip reports an unresolved import.",
  reason:
    "The imported module could not be resolved in Knip's configured project graph.",
  capability: "project.dependencies.unresolved",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "unresolved",
    },
  ],
});
