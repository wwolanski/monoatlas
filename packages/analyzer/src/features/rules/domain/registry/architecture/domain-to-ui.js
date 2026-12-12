import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const domainToUi = defineMessage({
  code: "BOUNDARY-003",
  subject: "dependency-edge",
  summary: "Domain must not depend on UI.",
  reason:
    "Domain logic must remain independent of presentation frameworks and components.",
  fix: "Move shared domain concepts into Domain and let UI depend on them, not the other way around.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
