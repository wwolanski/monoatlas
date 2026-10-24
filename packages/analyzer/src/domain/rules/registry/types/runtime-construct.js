import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const runtimeConstruct = defineMessage({
  code: "TYPE-002",
  summary:
    'Runtime construct "{{construct}}" is not allowed in a dedicated type file.',
  reason:
    "*.types.ts, *.types.example.ts and types/** are reserved exclusively for compile-time type contracts.",
  fix: "Move runtime values, functions, classes, enums, imports, re-exports or side effects to an implementation file.",
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "local/type-files-only",
      file: "src/infrastructure/eslint/rules/types/type-files-only.js",
    },
  ],
});
