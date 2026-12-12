import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const exportedTypeOutsideTypeFile = defineMessage({
  code: "TYPE-001",
  summary: "Shared or public type declarations must live in dedicated type files.",
  diagnosticSummary:
    'Shared or public type declaration "{{name}}" must live in a dedicated type file.',
  reason:
    "Types used by at least two concrete consumer files, and contracts exposed through a public API, must be separated from implementation code.",
  fix: 'Move "{{name}}" to a *.types.ts file (or *.types.example.ts for example content) or a file inside types/, then import or re-export it from there.',
  executors: [
    {
      provider: "monoatlas",
      integration: "repository-check",
      rule: "type-locality",
      file: "src/features/repository/infrastructure/adapters/out/type-locality.mjs",
    },
  ],
});
