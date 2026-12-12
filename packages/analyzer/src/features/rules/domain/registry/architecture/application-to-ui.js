import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const applicationToUi = defineMessage({
  code: "BOUNDARY-005",
  subject: "dependency-edge",
  summary: "Application must not depend on UI.",
  reason:
    "Application use cases must remain independent of presentation code.",
  fix: "Move the required contract to Application/Domain or make UI call Application instead.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
