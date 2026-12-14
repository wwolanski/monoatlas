import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const internalImportAlias = defineMessage({
  code: "API-023",
  subject: "import-specifier",
  summary: "Workspace-owned internal imports must preserve imported symbol names.",
  diagnosticSummary:
    'Internal import "{{symbol}}" from "{{source}}" must not be renamed to "{{localName}}".',
  reason:
    "Keeping an imported symbol's owner-assigned name visible prevents internal aliases from hiding its identity and complicating code search.",
  details: ["Source: {{source}}", "Imported symbol: {{symbol}}", "Local name: {{localName}}"],
  fix: 'Use the original imported name "{{symbol}}" throughout the importing file.',
  executors: [{
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: "local/no-internal-import-aliases",
    file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js",
  }],
});
