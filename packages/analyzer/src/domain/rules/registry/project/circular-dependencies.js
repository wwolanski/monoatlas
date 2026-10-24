import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const circularDependencies = defineMessage({
  code: "DEPS-005",
  summary: "Knip reports circular dependencies.",
  reason:
    "The static project graph contains a dependency cycle that may make module boundaries harder to reason about.",
  capability: "project.dependencies.cycles",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "cycles",
    },
  ],
});
