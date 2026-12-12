import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const runtimeConstruct = defineMessage({
  code: "TYPE-002",
  summary: "Dedicated type-contract files must contain only supported type declarations and type-only imports or re-exports.",
  diagnosticSummary:
    'Top-level declaration or statement "{{construct}}" is not supported in a dedicated type-contract file.',
  reason:
    "Dedicated type files accept type declarations and explicit type-only imports or re-exports. Other top-level forms, including ambient function declarations, are outside the supported contract syntax.",
  fix: "Express the contract with a supported type declaration such as a type alias or interface, and use import type or export type for referenced contracts; move implementation statements to an implementation file.",
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/type-files-only",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/types/type-files-only.js",
    },
  ],
});
