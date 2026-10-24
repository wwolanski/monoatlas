import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const doubleAssertion = defineMessage({
  code: "TYPESCRIPT-003",
  summary: "Double TypeScript assertions bypass validated boundaries.",
  executors: [
    {
      provider: "eslint",
      integration: "core-rule",
      rule: "no-restricted-syntax",
      file: "src/infrastructure/eslint/create-config.js",
    },
  ],
});
