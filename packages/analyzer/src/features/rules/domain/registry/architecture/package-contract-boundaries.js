import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

const executor = {
  provider: "monoatlas",
  integration: "native",
  rule: "workspace-graph",
  file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
};

export const browserPackageBoundary = defineMessage({
  code: "BOUNDARY-045",
  subject: "dependency-edge",
  summary: "A browser value graph must not reach a Node-only package entry or Node builtin.",
  reason: "Browser consumers must be able to load the complete value dependency graph without Node-only runtime capabilities.",
  fix: "Remove the Node-only dependency from the browser entry or expose a browser-capable package entry for the required behavior.",
  capability: "architecture.packages.browser-node-boundary",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["workspace", "packages", "browser", "boundaries"],
  executors: [executor],
});

export const productionToolingPackageBoundary = defineMessage({
  code: "BOUNDARY-046",
  subject: "dependency-edge",
  summary: "A production runtime graph must not reach a tooling-only package entry.",
  reason: "Production runtime code must not depend on tooling-only packages that are absent from its runtime contract.",
  fix: "Move the dependency to an explicit tooling entry or use a package entry that declares a production capability.",
  capability: "architecture.packages.production-tooling-boundary",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["workspace", "packages", "tooling", "boundaries"],
  executors: [executor],
});

export const publicContractTypeBoundary = defineMessage({
  code: "API-007",
  subject: "export-declaration",
  summary: "Public contracts packages must not expose recognized framework or ORM types.",
  diagnosticSummary: "A public contracts package exposes a recognized framework or ORM type.",
  reason: "Public contracts must remain independent of transport and persistence implementation types.",
  fix: "Replace the framework or ORM type with a framework-neutral value contract owned by the contracts package.",
  capability: "architecture.packages.public-contract-types",
  certainty: "static-approximation",
  defaultSeverity: "error",
  tags: ["workspace", "packages", "api", "types"],
  details: ["Recognition covers Fastify, Express, Prisma, TypeORM, and Sequelize package roots in public declaration signatures and re-exports. Arbitrary type transformations remain outside static proof."],
  executors: [executor],
});
