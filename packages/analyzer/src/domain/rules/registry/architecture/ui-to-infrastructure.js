import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const uiToInfrastructure = defineMessage({
  code: "ARCH-006",
  summary: "UI must not depend directly on Infrastructure.",
  reason:
    "Presentation code should use application/domain APIs instead of concrete technical implementations.",
  fix: "Call an Application use case/service or depend on a public contract instead of importing Infrastructure directly.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/infrastructure/eslint/create-config.js",
    },
  ],
});
