import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const publicApiExportAlias = defineMessage({
  code: "API-004",
  subject: "export-declaration",
  summary:
    "Selected module entries and package facades must preserve each symbol's original name.",
  diagnosticSummary:
    'Module public API must not rename "{{localName}}" to "{{exportedName}}".',
  reason:
    "Module entries preserve the name assigned by the symbol's owner. Package facades may opt into stable names when that is part of their distribution contract.",
  fix: 'Export "{{localName}}" under its original name. If a package facade has an intentional external name, declare the package facade naming policy instead of applying the module-entry rule.',
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-public-api-export-alias",
      file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js",
    },
  ],
});
