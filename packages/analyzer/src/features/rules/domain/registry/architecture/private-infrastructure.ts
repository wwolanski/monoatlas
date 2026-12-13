import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const privateInfrastructure = defineMessage({
  code: "BOUNDARY-008",
  subject: "dependency-edge",
  summary: "Modules must not depend on another module's Infrastructure implementation.",
  diagnosticSummary: "Infrastructure is private to its owning module.",
  reason:
    "Other modules must not depend on another module's technical implementation.",
  fix: "Use the target module's public API. If a capability is missing, expose an appropriate Application/Domain contract through that public API.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
