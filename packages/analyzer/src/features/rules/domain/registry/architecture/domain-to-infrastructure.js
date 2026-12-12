import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const domainToInfrastructure = defineMessage({
  code: "BOUNDARY-002",
  subject: "dependency-edge",
  summary: "Domain must not depend on Infrastructure.",
  reason:
    "Infrastructure is an implementation detail and dependencies must point inward.",
  fix: "Define the required contract/port in Domain or Application and implement it in Infrastructure.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
