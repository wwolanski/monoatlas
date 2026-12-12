import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";

const executor = {
  provider: "monoatlas",
  integration: "native",
  rule: "workspace-graph",
  file: "src/features/analysis/infrastructure/adapters/out/checks/workspace-graph.js",
};

export const applicationWorkspaceBoundary = defineMessage({
  code: "BOUNDARY-043",
  subject: "dependency-edge",
  summary: "Applications must not import source owned by other applications.",
  diagnosticSummary: "An application imports source owned by another application.",
  reason: "Applications are independent workspace owners and must share reusable contracts through packages rather than source imports.",
  fix: "Move the shared contract or behavior into a package consumed by both applications.",
  capability: "architecture.workspace.application-dependencies",
  certainty: "static-approximation",
  tags: ["workspace", "applications", "boundaries"],
  executors: [executor],
});

export const packageApplicationBoundary = defineMessage({
  code: "BOUNDARY-044",
  subject: "dependency-edge",
  summary: "Packages must not import application-owned source.",
  diagnosticSummary: "A package imports source owned by an application.",
  reason: "Reusable packages must not take a dependency on application implementation or presentation code.",
  fix: "Move reusable contracts or behavior into a package, then let the application and package consume that lower-level contract.",
  capability: "architecture.workspace.package-application-dependencies",
  certainty: "static-approximation",
  tags: ["workspace", "packages", "boundaries"],
  executors: [executor],
});
