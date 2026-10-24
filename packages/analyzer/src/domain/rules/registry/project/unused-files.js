import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unusedFiles = defineMessage({
  code: "DEAD-001",
  summary: "Knip reports an unused file.",
  reason:
    "Project-level static analysis did not find a configured entry point or consumer for this file.",
  capability: "project.dead-code.files",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "files",
    },
  ],
});
