import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const sharedToApp = defineMessage({
  code: "BOUNDARY-020",
  subject: "dependency-edge",
  summary: "Shared code must not depend on application composition.",
  reason:
    "The app directory wires application-specific services, providers, and routes. Shared code must remain reusable without depending on this wiring.",
  fix: "Keep application wiring in app. Define any contract needed by shared code in shared, then supply the implementation or configuration from app through parameters, callbacks, or providers.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/create-config.js",
    },
  ],
});
