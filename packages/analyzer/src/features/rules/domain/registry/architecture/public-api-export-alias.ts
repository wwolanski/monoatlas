import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const publicApiExportAlias = defineMessage({
  code: "API-004",
  subject: "export-declaration",
  summary:
    "Module public APIs must preserve each symbol's original name.",
  diagnosticSummary:
    'Module public API must not rename "{{localName}}" to "{{exportedName}}".',
  reason:
    "Public symbols should preserve the name assigned by their actual owner so one symbol has one stable identity throughout the repository.",
  fix: 'Export "{{localName}}" under its original name. If the public name should be different, rename the symbol at its actual owner instead of aliasing it in the module public API.',
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-public-api-export-alias",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-public-api-export-alias.js",
    },
  ],
});
