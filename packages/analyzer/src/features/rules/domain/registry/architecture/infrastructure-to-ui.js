import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const infrastructureToUi = defineMessage({
  code: "BOUNDARY-009",
  subject: "dependency-edge",
  summary: "Infrastructure must not depend on UI.",
  reason:
    "Technical adapters must remain independent of presentation code so dependencies continue to point inward.",
  fix: "Move presentation behavior to UI or expose an Infrastructure capability through an Application/Domain contract.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
