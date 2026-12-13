import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const productionToTests = defineMessage({
  code: "BOUNDARY-010",
  subject: "dependency-edge",
  summary: "Production code must not depend on test-only code.",
  reason:
    "Tests, fixtures and mocks are not part of the production dependency graph.",
  fix: "Move reusable production logic/data into a production module and let the tests import it from there.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
