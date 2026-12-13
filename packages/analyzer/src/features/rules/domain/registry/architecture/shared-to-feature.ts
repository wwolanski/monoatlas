import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const sharedToFeature = defineMessage({
  code: "BOUNDARY-019",
  subject: "dependency-edge",
  summary: "Shared code must not depend on feature modules.",
  reason:
    "The shared directory contains reusable code that features may depend on; importing a feature, including its public API or types, reverses that dependency direction.",
  fix: "Keep feature-specific logic in the owning feature. For reusable behavior, define a feature-independent contract in shared and pass feature-specific data or callbacks from the consumer.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
