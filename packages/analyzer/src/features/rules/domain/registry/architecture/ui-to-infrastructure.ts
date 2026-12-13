import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const uiToInfrastructure = defineMessage({
  code: "BOUNDARY-006",
  subject: "dependency-edge",
  summary: "UI must not depend directly on Infrastructure.",
  reason:
    "Presentation code should use application/domain APIs instead of concrete technical implementations.",
  fix: "Call an Application use case/service or depend on a public contract instead of importing Infrastructure directly.",
  configuration: { architecture: {
    status: "declared", effects: ["backend-ui-adapter-privacy", "remote-cache-ui-privacy"],
    reason: "Feature backend and remote-cache policies keep concrete infrastructure private from UI code.",
  } },
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
