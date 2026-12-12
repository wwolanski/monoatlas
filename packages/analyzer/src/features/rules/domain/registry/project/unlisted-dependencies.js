import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unlistedDependencies = defineMessage({
  code: "DEPS-003",
  summary: "Imported packages must be declared in the importing workspace manifest.",
  diagnosticSummary: "An imported package is not declared in the importing workspace manifest.",
  reason:
    "A package import without a declaration depends on workspace hoisting or a transitive installation and is not reproducible from the importing workspace contract.",
  fix: "Declare the imported package in the importing workspace manifest section appropriate to its use; do not rely on a transitive or hoisted installation.",
  capability: "project.dependencies.unlisted",
  certainty: "static-approximation",
  tags: ["knip"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "unlisted",
    },
    {
      provider: "monoatlas",
      integration: "native",
      rule: "workspace-graph",
      file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
    },
  ],
});
