import { defineMessage } from "#src/registry/define-message.js";

export const doubleAssertion = defineMessage({
  code: "TYPESCRIPT-003",
  summary: "Double TypeScript assertions bypass validated boundaries.",
  executors: [
    {
      provider: "eslint",
      integration: "core-rule",
      rule: "no-restricted-syntax",
      file: "src/config/create-config.js",
    },
  ],
});
