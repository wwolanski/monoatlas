import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const internalReExport = defineMessage({
  code: "API-005",
  subject: "export-declaration",
  summary: "Internal files must not re-export symbols from other modules.",
  diagnosticSummary: 'Non-public-API file re-exports "{{symbol}}" from another module.',
  reason:
    "Re-exports are reserved for designated public API boundaries. Internal code should import symbols directly from their owner.",
  details: [
    "Forwarding file: {{forwardingFile}}",
    "Imported from: {{source}}",
  ],
  fix: 'Remove the forwarding export and update consumers to import "{{symbol}}" directly from its owner. For an intended public API, use the feature entrypoint or declare the package source entrypoint via package.json exports and its build rootDir/outDir; use packages.<id>.architecture.decisions.source-entrypoints when that mapping is ambiguous.',
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-internal-reexports",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-internal-reexports.js",
    },
  ],
});
