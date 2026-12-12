import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const innerLayerToComposition = defineMessage({
  code: "BOUNDARY-013",
  subject: "dependency-edge",
  summary: "Inner feature layers must not depend on Composition.",
  reason:
    "Composition is the outermost wiring layer and may depend inward; reversing that direction couples business code to bootstrap details.",
  fix: "Move the wiring to Composition and make the inner layer depend on an Application/Domain contract.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
