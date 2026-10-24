import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unusedDependencies = defineMessage({
  code: "DEPS-001",
  summary: "Knip reports an unused dependency.",
  reason:
    "The dependency is declared in the project manifest but is not reached from the configured project graph.",
  capability: "project.dependencies.unused",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "dependencies",
    },
  ],
});
