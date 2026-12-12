import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const privatePackageImport = defineMessage({
  code: "BOUNDARY-017",
  subject: "dependency-edge",
  summary: "Imports into other workspace packages must use their declared public entrypoints.",
  diagnosticSummary: 'Import "{{specifier}}" crosses into private source of {{packageName}}.',
  reason: "Consumers of a workspace package should use its declared package exports so the import follows the same public contract as the build.",
  fix: "Import from a subpath declared in the target package.json#exports. If this module is intended as a new public API, add a deliberate export and its source entrypoint.",
  capability: "architecture.packages.public-imports",
  certainty: "static-approximation",
  tags: ["packages", "imports", "public-api"],
  executors: [
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/no-private-package-imports", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js" },
    { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js" },
  ],
});
