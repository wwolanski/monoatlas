import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const domainToInfrastructureFramework = defineMessage({
  code: "BOUNDARY-012",
  subject: "dependency-edge",
  summary:
    "Domain must not depend on infrastructure frameworks or concrete adapters.",
  reason:
    "Domain should express business rules without depending on storage, transport or persistence technology.",
  fix: "Introduce a framework-independent contract/port and move the concrete integration to Infrastructure.",
  details: ["Also applies to the domain role of enabled layered or active auto packages. Package checks use the same fixed infrastructure and persistence patterns as the existing domain boundary."],
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/infrastructure/eslint/create-config.js",
    },
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/package-domain-infrastructure-boundary",
      messageIds: ["violation"],
      file: "src/infrastructure/eslint/rules/architecture/core-boundaries.js",
    },
  ],
});
