import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const domainToUiFramework = defineMessage({
  code: "BOUNDARY-011",
  subject: "dependency-edge",
  summary: "Domain must not depend on presentation frameworks.",
  reason: "Domain must remain framework-independent.",
  fix: "Move presentation-specific code to UI and keep only framework-agnostic domain logic/types in Domain.",
  details: ["Also applies to the domain role of enabled layered or active auto packages. Package checks preserve the existing exact and subpath package patterns."],
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/package-domain-presentation-boundary",
      messageIds: ["violation"],
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-boundaries.js",
    },
  ],
});
