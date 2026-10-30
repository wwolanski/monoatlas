import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const publishedTypesDependency = defineMessage({
  code: "DEPS-016",
  subject: "dependency-edge",
  summary: "Published public declarations must declare external type dependencies for consumers.",
  reason: "Consumers need every external package used by public declarations to be available through the published package's consumer dependency contract.",
  fix: "Declare each external type dependency in dependencies, peerDependencies, or optionalDependencies according to package ownership and consumer installation needs.",
  capability: "project.dependencies.published-types-manifest",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["workspace", "packages", "dependencies", "types"],
  details: ["Type-only dependencies satisfy this requirement when declared in a consumer-installed dependency section. The checker follows declaration surfaces selected by public exports and does not prove arbitrary type transformations."],
  executors: [{
    provider: "repoatlas",
    integration: "native",
    rule: "workspace-graph",
    file: "src/infrastructure/repository/checks/workspace-graph.js",
  }],
});
