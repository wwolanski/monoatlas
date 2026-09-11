import { defineMessage } from "../define-message.js";

export const uiToInfrastructure = defineMessage({
  code: "ARCH-006",
  summary: "UI must not depend directly on Infrastructure.",
  reason:
    "Presentation code should use application/domain APIs instead of concrete technical implementations.",
  fix: "Call an Application use case/service or depend on a public contract instead of importing Infrastructure directly.",
  executors: [
    {
      kind: "eslint-plugin",
      plugin: "eslint-plugin-boundaries",
      rule: "boundaries/dependencies",
      file: "eslint.config.js",
    },
  ],
});
