import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const indirectReExport = defineMessage({
  code: "API-024",
  subject: "export-declaration",
  summary: "Internal files must not re-export symbols through an intermediate file.",
  diagnosticSummary:
    'Internal file "{{forwardingFile}}" indirectly re-exports "{{symbol}}" from "{{source}}".',
  reason:
    "A forwarding file obscures the actual symbol owner. Internal consumers should import from that owner, while public module entries can define deliberate APIs.",
  details: ["Forwarding file: {{forwardingFile}}", "Actual source: {{source}}"],
  fix: "Remove the forwarding declaration. Route consumers through an already designated public API for the owning module, or change that module's API to expose an intentional contract while keeping private implementation details private.",
  executors: [{
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: "local/no-indirect-reexports",
    file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js",
  }],
});
