import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedDependencies = defineMessage({
  code: "DEPS-001",
  summary: "Each production dependency must have a statically visible use from a configured entry point.",
  diagnosticSummary: "Knip reports an unused dependency.",
  reason:
    "Knip found no use of this production dependency in the configured project graph. Dynamic loading or generated code may not be represented in that graph.",
  fix: "If project code needs the package, add a statically visible use or correct Knip's project entry points; otherwise remove it from dependencies.",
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
