import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unusedDevDependencies = defineMessage({
  code: "DEPS-002",
  summary: "Each development dependency must have a statically visible use from a configured project entry point.",
  diagnosticSummary: "Knip reports an unused devDependency.",
  reason:
    "Knip found no use of this development dependency in the configured project graph. Scripts, generated tooling or external tasks may not be represented in that graph.",
  fix: "If project tooling needs the package, add the relevant script or entry point to Knip's configuration; otherwise remove it from devDependencies.",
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
