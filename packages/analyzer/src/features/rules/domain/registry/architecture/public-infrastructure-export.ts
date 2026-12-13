import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const publicInfrastructureExport = defineMessage({
  code: "API-001",
  subject: "export-declaration",
  summary: "Module public API must not expose Infrastructure.",
  reason: "Infrastructure is a private implementation detail of the module.",
  fix: "Export a domain contract or application operation. Assemble the operation in composition and keep the infrastructure implementation private.",
  configuration: { architecture: {
    status: "declared", effects: ["backend-public-api-privacy", "remote-cache-public-api-privacy"],
    reason: "Feature backend and remote-cache policies keep infrastructure implementations private from the module public API.",
  } },
  executors: [
    {
      provider: "eslint-plugin-boundaries",
      integration: "eslint-plugin",
      rule: "boundaries/dependencies",
      file: "src/features/analysis/infrastructure/eslint/create-config.js",
    },
  ],
});
