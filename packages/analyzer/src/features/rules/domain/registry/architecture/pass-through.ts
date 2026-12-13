import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const passThrough = defineMessage({
  code: "API-002",
  subject: "export-declaration",
  summary: "Module public APIs must export symbols directly from their owning files.",
  diagnosticSummary:
    'Public API symbol "{{symbol}}" is exposed through a pass-through forwarding layer.',
  reason:
    "The module public API must expose symbols from their actual owner instead of hiding their origin behind forwarding files.",
  details: [
    "Pass-through file: {{passThroughFile}}",
    "Actual source: {{sourceFile}}",
  ],
  fix: 'Re-export "{{symbol}}" directly from its actual owner in the module root public API, or make the intermediate layer a genuine owner by adding the behavior or composition that belongs there.',
  executors: [
    {
      provider: "monoatlas",
      integration: "custom-eslint-rule",
      rule: "local/no-pass-through-public-api",
      file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/no-pass-through-public-api.js",
    },
  ],
});
