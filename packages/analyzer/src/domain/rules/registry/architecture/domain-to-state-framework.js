import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const domainToStateFramework = defineMessage({
  code: "ARCH-016",
  summary:
    "Domain must not depend on application state frameworks or stores.",
  reason:
    "Domain logic must remain independent of application state management and workflow runtimes.",
  fix: "Pass framework-independent values or ports into Domain and keep Zustand/XState/store access in Application or Composition.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/infrastructure/eslint/create-config.js",
    },
  ],
});
