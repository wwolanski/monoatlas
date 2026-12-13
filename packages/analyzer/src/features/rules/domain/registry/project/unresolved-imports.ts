import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unresolvedImports = defineMessage({
  code: "DEPS-004",
  summary: "The configured project graph must resolve each imported module.",
  diagnosticSummary: "The configured project graph cannot resolve an imported module.",
  reason:
    "The import target is not resolvable using the paths, aliases, extensions and package metadata visible to Knip. This static result may differ from runtime resolution.",
  fix: "Correct the import path or package entry point, or update the relevant Knip resolver settings so they match the project's actual module resolution.",
  capability: "project.dependencies.unresolved",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "knip",
      integration: "cli",
      rule: "unresolved",
    },
  ],
});
