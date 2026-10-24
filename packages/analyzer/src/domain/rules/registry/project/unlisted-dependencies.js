import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unlistedDependencies = defineMessage({
  code: "DEPS-003",
  summary: "Knip reports an unlisted dependency.",
  reason:
    "The project imports a package that is not declared in the relevant manifest.",
  capability: "project.dependencies.unlisted",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "unlisted",
    },
  ],
});
