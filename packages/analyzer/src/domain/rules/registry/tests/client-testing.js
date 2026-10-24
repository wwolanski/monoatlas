import { defineMessage } from "#src/domain/rules/registry/define-message.js";

export const clientTestLayout = defineMessage({
  code: "TEST-003",
  summary: "Client tests must live outside source and mirror application responsibilities.",
  reason: "Separating tests from production source keeps shipped modules focused and gives every client test a clear architectural owner.",
  fix: "Move colocated tests to the mirrored path under paths.tests. Put browser journeys under paths.tests/e2e and reusable helpers under paths.tests/support.",
  capability: "tests.client.layout",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["tests", "repository-structure", "client"],
  defaultSeverity: "error",
  configuration: { optionsSchema: { type: "object", additionalProperties: false, properties: {} } },
  executors: [{ provider: "repoatlas", integration: "native", rule: "client-test-layout", file: "src/infrastructure/repository/checks/client-testing.js" }],
});

export const clientTestTooling = defineMessage({
  code: "TEST-004",
  summary: "Client test tooling and setup must be declared and installed consistently.",
  reason: "A reproducible test command needs the supported runner, environment, test libraries, setup file, and coverage provider when coverage is selected.",
  fix: "Add the missing vitest.config.js or client test setup file, and declare and install the supported client testing packages in the package that owns paths.source. RepoAtlas checks presence and versions; it does not execute configuration files or tests.",
  capability: "tests.client.tooling",
  certainty: "deterministic",
  provider: "repoatlas",
  tags: ["tests", "dependencies", "client"],
  defaultSeverity: "error",
  configuration: { optionsSchema: { type: "object", additionalProperties: false, properties: {} } },
  executors: [{ provider: "repoatlas", integration: "native", rule: "client-test-tooling", file: "src/infrastructure/repository/checks/client-testing.js" }],
});
