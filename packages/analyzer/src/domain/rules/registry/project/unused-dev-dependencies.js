import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unusedDevDependencies = defineMessage({
  code: "DEPS-002",
  summary: "Knip reports an unused devDependency.",
  reason:
    "The devDependency is declared in the project manifest but is not reached from the configured project graph.",
  capability: "project.dependencies.dev-unused",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "devDependencies",
    },
  ],
});
