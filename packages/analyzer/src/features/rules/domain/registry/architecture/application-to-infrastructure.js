import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const applicationToInfrastructure = defineMessage({
  code: "BOUNDARY-004",
  subject: "dependency-edge",
  summary: "Application must not depend on Infrastructure.",
  reason:
    "Application should orchestrate use cases through abstractions, not concrete technical implementations.",
  fix: "Depend on a port/interface defined in Application or Domain and provide its implementation from Infrastructure.",
  configuration: { architecture: {
    status: "declared", effects: ["backend-adapter-privacy", "remote-cache-privacy"],
    reason: "Feature backend and remote-cache policies keep concrete infrastructure private from application code.",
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
