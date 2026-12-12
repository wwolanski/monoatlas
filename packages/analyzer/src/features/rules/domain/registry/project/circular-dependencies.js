import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const circularDependencies = defineMessage({
  code: "DEPS-005",
  summary: "Configured project dependency graphs must be acyclic.",
  diagnosticSummary: "The configured project graph contains a dependency cycle.",
  reason:
    "The reported import path returns to a module already in the dependency chain, creating a cycle in the selected executor's static graph. Runtime and type-only dependency paths have distinct semantics.",
  fix: "Break the reported cycle by moving shared contracts or behavior to an appropriate lower-level module, or by reversing the dependency through an explicit interface.",
  capability: "project.dependencies.cycles",
  certainty: "static-approximation",
  provider: "knip",
  tags: ["knip"],
  defaultSeverity: "warning",
  executors: [
    { provider: "monoatlas", integration: "native", rule: "server-architecture", file: "src/features/analysis/composition/workspace-server-analysis.js" },
    {
      provider: "knip",
      integration: "cli",
      rule: "cycles",
    },
    {
      provider: "monoatlas",
      integration: "native",
      rule: "workspace-graph",
      file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
    },
  ],
});
