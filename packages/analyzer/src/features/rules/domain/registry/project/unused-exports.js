import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedExports = defineMessage({
  code: "DEAD-002",
  summary: "Exports must have a consumer visible in the configured project graph.",
  diagnosticSummary: "Knip reports an unused export.",
  reason:
    "Knip found no path from the configured project entry points to this export in its static project graph. Dynamic access or consumers outside that graph may not be visible.",
  fix: "If consumers need this export, connect it through a configured entry point or statically visible import; otherwise remove the export.",
  capability: "project.dead-code.exports",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "exports",
    },
  ],
});
