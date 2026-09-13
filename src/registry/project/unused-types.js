import { defineMessage } from "../define-message.js";

export const unusedTypes = defineMessage({
  code: "DEAD-003",
  summary: "Knip reports an unused exported type.",
  reason:
    "The exported type is not reached from the configured project entry points in Knip's static project graph.",
  capability: "project.dead-code.types",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      kind: "provider-adapter",
      provider: "knip",
      rule: "types",
    },
  ],
});
