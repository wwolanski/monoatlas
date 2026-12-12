import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const forbiddenPackageDependency = defineMessage({
  code: "BOUNDARY-018",
  subject: "dependency-edge",
  summary: "Packages must not depend on packages outside their allowed dependencies.",
  diagnosticSummary: "{{sourcePackage}} depends on {{targetPackage}}, which is outside its allowed package dependencies.",
  reason: "This package declares an explicit dependency allowlist in architecture.decisions.allowed-dependencies.",
  fix: "Move the required contract to an allowed package, or update architecture.decisions.allowed-dependencies when the architecture intentionally permits this dependency.",
  capability: "architecture.packages.allowed-dependencies",
  certainty: "static-approximation",
  tags: ["packages", "dependencies"],
  executors: [
    { provider: "monoatlas", integration: "custom-eslint-rule", rule: "local/allowed-package-dependencies", file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js" },
    { provider: "monoatlas", integration: "native", rule: "workspace-graph", file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js" },
  ],
});
