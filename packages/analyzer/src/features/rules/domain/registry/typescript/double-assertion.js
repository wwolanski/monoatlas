import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const doubleAssertion = defineMessage({
  code: "TYPESCRIPT-003",
  summary: "TypeScript code must not chain `as` assertions.",
  diagnosticSummary: "Double TypeScript assertions bypass validated boundaries.",
  reason: "Casting through two unrelated types suppresses TypeScript's compatibility checks without proving that the value has the asserted shape.",
  fix: "Validate the value at runtime and narrow it from unknown, or correct the source type so the conversion is checked directly.",
  executors: [
    {
      provider: "eslint",
      integration: "core-rule",
      rule: "no-restricted-syntax",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
