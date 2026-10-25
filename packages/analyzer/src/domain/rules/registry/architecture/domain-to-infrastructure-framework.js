import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const domainToInfrastructureFramework = defineMessage({
  code: "BOUNDARY-012",
  subject: "dependency-edge",
  summary:
    "Domain must not depend on infrastructure frameworks or concrete adapters.",
  reason:
    "Domain should express business rules without depending on storage, transport or persistence technology.",
  fix: "Introduce a framework-independent contract/port and move the concrete integration to Infrastructure.",
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/infrastructure/eslint/create-config.js",
    },
  ],
});
