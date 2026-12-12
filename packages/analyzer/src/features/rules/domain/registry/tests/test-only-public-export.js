import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const testOnlyPublicExport = defineMessage({
  code: "TEST-002",
  family: "TEST",
  subject: "export-declaration",
  summary: "Feature public exports must not be consumed only by module-owned tests.",
  diagnosticSummary: "A feature public export is consumed only by module-owned tests.",
  reason:
    "A symbol promoted to a feature entrypoint only for a white-box test enlarges the production API and hides incorrect test ownership. Contract and external tests are intentionally excluded from this signal.",
  fix:
    "Remove the test-only public re-export and test existing public behavior, or move the white-box test under the owning module. Retain the export only when a documented external production contract requires it; a scoped exception requires that evidence and must not be added merely to silence this rule.",
  capability: "tests.public-api.test-only-export",
  certainty: "static-approximation",
  provider: "monoatlas",
  tags: ["tests", "boundaries", "exports"],
  defaultSeverity: "warning",
  configuration: {
    optionsSchema: {
      type: "object",
      additionalProperties: false,
      properties: {},
    },
  },
  executors: [
    {
      provider: "monoatlas",
      integration: "native",
      rule: "test-only-public-export",
      file: "src/features/analysis/infrastructure/adapters/out/checks/test-only-public-exports.js",
    },
  ],
});
