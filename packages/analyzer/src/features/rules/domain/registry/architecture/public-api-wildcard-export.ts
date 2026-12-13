import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const publicApiWildcardExport = defineMessage({
  code: "API-003",
  subject: "export-declaration",
  summary: "Module public API must not use wildcard re-exports.",
  reason:
    "The module root index is an explicit public API manifest. Wildcard exports can expose newly added internal symbols without an intentional public API decision.",
  fix: "Replace export * / export type * with explicit named re-exports of the symbols intentionally belonging to the module public API.",
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-public-api-wildcard-export",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-wildcard-export.js",
    },
  ],
});
