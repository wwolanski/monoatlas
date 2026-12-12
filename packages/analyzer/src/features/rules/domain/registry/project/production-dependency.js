import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

export const productionDependency = defineMessage({
  code: "DEPS-015",
  summary: "Production value imports must not rely solely on devDependencies.",
  diagnosticSummary: "A production value import is declared only as a development dependency.",
  reason: "Production code needs a dependency contract that remains available in the deployed workspace; devDependencies do not express that runtime requirement.",
  fix: "Declare the runtime contract in dependencies, or use peerDependencies or optionalDependencies when that matches the package's role.",
  capability: "project.dependencies.production-manifest",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["workspace", "dependencies", "runtime"],
  executors: [{
    provider: "monoatlas",
    integration: "native",
    rule: "workspace-graph",
    file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
  }],
});
