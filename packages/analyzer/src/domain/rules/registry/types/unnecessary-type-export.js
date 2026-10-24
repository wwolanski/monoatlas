import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const unnecessaryTypeExport = defineMessage({
  code: "TYPE-003",
  summary:
    'Type declaration "{{name}}" is exported without an external concrete consumer.',
  reason:
    "Local implementation details should remain private, while unused exports create an accidental API surface.",
  fix: 'Remove the export from "{{name}}", or remove the declaration when it is unused.',
  executors: [
    {
      provider: "repoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/infrastructure/repository/check-type-locality.mjs",
    },
  ],
});
