import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const domainToInfrastructureFramework = defineMessage({
  code: "BOUNDARY-012",
  subject: "dependency-edge",
  summary:
    "Domain must not depend on client or server infrastructure frameworks or concrete adapters.",
  reason:
    "Domain should express business rules without depending on storage, transport or persistence technology.",
  fix: "Introduce a framework-independent contract/port and move the concrete integration to Infrastructure.",
  details: ["The fixed infrastructure catalog includes client transport, server HTTP frameworks, Node I/O builtins, and persistence drivers and ORMs; it is a bounded package list, not a classifier for every dependency purpose.", "Also applies to the domain role of enabled layered or active auto packages. Package checks use the same fixed infrastructure and persistence patterns as the existing domain boundary."],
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
      rule: "local/package-domain-infrastructure-boundary",
      messageIds: ["violation"],
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-boundaries.js",
    },
  ],
});
