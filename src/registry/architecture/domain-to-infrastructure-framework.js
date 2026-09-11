import { defineMessage } from "../define-message.js";

export const domainToInfrastructureFramework = defineMessage({
  code: "ARCH-013",
  summary:
    "Domain must not depend on infrastructure frameworks or concrete adapters.",
  reason:
    "Domain should express business rules without depending on storage, transport or persistence technology.",
  fix: "Introduce a framework-independent contract/port and move the concrete integration to Infrastructure.",
  executors: [
    {
      kind: "eslint-plugin",
      plugin: "eslint-plugin-boundaries",
      rule: "boundaries/dependencies",
      file: "eslint.config.js",
    },
  ],
});
