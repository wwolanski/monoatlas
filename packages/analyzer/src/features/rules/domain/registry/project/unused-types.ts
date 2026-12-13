import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedTypes = defineMessage({
  code: "DEAD-003",
  summary: "Exported types must have a consumer visible in the configured project graph.",
  diagnosticSummary: "Knip reports an unused exported type.",
  reason:
    "Knip found no type reference from the configured project entry points to this exported type in its static project graph. Type use by generated declarations or external consumers may not be visible.",
  fix: "If consumers need this type, expose it through a configured entry point and a statically visible type reference; otherwise remove the export.",
  capability: "project.dead-code.types",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "types",
    },
  ],
});
