import { defineMessage } from "#src/registry/define-message.js";

export const noRelativeInternalImports = defineMessage({
  code: "IMPORT-002",
  summary:
    'Relative module specifier "{{specifier}}" is forbidden in the configured source scope.',
  reason:
    'Internal project modules must use the canonical "{{canonicalAlias}}" alias.',
  fix:
    'Replace the relative specifier with the equivalent "{{canonicalAlias}}..." path.',
  capability: "code.imports.canonical-internal-alias",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["imports", "architecture"],
  defaultSeverity: "error",
  executors: [
    {
      provider: "repoatlas",
      integration: "custom-eslint-rule",
      rule: "internal-import-alias/no-relative-imports",
      file: "src/eslint-rules/no-relative-internal-imports.js",
    },
  ],
});
