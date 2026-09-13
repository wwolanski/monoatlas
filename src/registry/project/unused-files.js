import { defineMessage } from "../define-message.js";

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
      kind: "provider-adapter",
      provider: "knip",
      rule: "files",
    },
  ],
});
