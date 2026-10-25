import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const circularDependencies = defineMessage({
  code: "DEPS-005",
  summary: "The configured project graph contains a dependency cycle.",
  reason:
    "The reported import path returns to a module already in the dependency chain, creating a cycle in Knip's static graph. The cycle can couple module initialization and make changes harder to isolate.",
  fix: "Break the reported cycle by moving shared contracts or behavior to an appropriate lower-level module, or by reversing the dependency through an explicit interface.",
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
