import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const domainToApplication = defineMessage({
  code: "BOUNDARY-001",
  subject: "dependency-edge",
  summary: "Domain must not depend on Application.",
  reason:
    "Domain is the innermost layer and must remain independent of application workflows.",
  fix: "Move the required abstraction or domain concept into Domain, or invert the dependency so Application depends on Domain.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
