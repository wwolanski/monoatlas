import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const domainToUiFramework = defineMessage({
  code: "BOUNDARY-011",
  subject: "dependency-edge",
  summary: "Domain must not depend on presentation frameworks.",
  reason: "Domain must remain framework-independent.",
  fix: "Move presentation-specific code to UI and keep only framework-agnostic domain logic/types in Domain.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/infrastructure/eslint/create-config.js",
    },
  ],
});
