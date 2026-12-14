import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const internalNamespaceImport = defineMessage({
  code: "API-022",
  subject: "import-specifier",
  summary: "Workspace-owned internal imports must name the symbols they use.",
  diagnosticSummary:
    'Import the members of "{{source}}" explicitly instead of using namespace "{{localName}}".',
  reason:
    "Named imports make each dependency on a workspace-owned module explicit and keep internal APIs reviewable.",
  details: ["Source: {{source}}", "Namespace: {{localName}}"],
  fix: "Replace the namespace binding with named imports for the members you use. When a library expects a registry object, assemble its explicit members at the integration boundary and preserve the keys the library expects.",
  executors: [{
    provider: "monoatlas",
    integration: "custom-eslint-rule",
    rule: "local/no-internal-namespace-imports",
    file: "src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js",
  }],
});
