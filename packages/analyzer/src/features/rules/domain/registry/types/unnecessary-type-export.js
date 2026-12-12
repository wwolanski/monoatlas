import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const unnecessaryTypeExport = defineMessage({
  code: "TYPE-003",
  summary: "Exported type declarations must have an external concrete consumer.",
  diagnosticSummary:
    'Type declaration "{{name}}" is exported without an external concrete consumer.',
  reason:
    "Local implementation details should remain private, while unused exports create an accidental API surface.",
  fix: 'Remove the export from "{{name}}", or remove the declaration when it is unused.',
  executors: [
    {
      provider: "monoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/features/repository/infrastructure/adapters/out/type-locality.mjs",
    },
  ],
});
