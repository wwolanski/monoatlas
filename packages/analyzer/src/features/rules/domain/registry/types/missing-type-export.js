import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const missingTypeExport = defineMessage({
  code: "TYPE-007",
  summary:
    "Dedicated type files must export a type contract or a type-only re-export.",
  diagnosticSummary:
    "Dedicated type file contains no file-exported type contract or type-only re-export.",
  reason:
    "*.types.ts, *.types.example.ts and types/** are reserved for declarations intentionally exposed beyond their own file, or for type-only barrels.",
  fix: "Move purely local type/interface declarations next to the implementation that uses them, or export the intended type contract from this file.",
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/type-file-requires-export",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-file-requires-export.js",
    },
  ],
});
