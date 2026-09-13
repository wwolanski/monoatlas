import { defineMessage } from "../define-message.js";

export const unusedExports = defineMessage({
  code: "DEAD-002",
  summary: "Knip reports an unused export.",
  reason:
    "The export is not reached from the configured project entry points in Knip's static project graph.",
  capability: "project.dead-code.exports",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      kind: "provider-adapter",
      provider: "knip",
      rule: "exports",
    },
  ],
});
