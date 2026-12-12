import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const genericTypesFileName = defineMessage({
  code: "TYPE-006",
  summary: "A file inside a types/ tree must not be named types.ts.",
  reason:
    'The types/ directory already communicates the category, so "types.ts" provides no meaningful grouping information.',
  fix: "Rename the file to describe the contained contract group, for example contracts.ts, api.ts, processing.ts, or another domain-specific name.",
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-types-types-file",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/types/no-types-types-file.js",
    },
  ],
});
