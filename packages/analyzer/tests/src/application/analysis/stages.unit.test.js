import { describe, expect, it, vi } from "vitest";


import { analyzeWorkspace } from "#src/application/analysis/analyze-workspace.js";
import {
  createExecutionRecord,
  repositoryScope,
} from "#src/application/analysis/execution-evidence.js";
import {
  stageExecutorState,
} from "#src/application/analysis/stages.js";
import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";

import { explicitFixtureConfig } from "../../../../../../tests/support/explicit-fixture-config.js";

const configFor = (overrides = {}) => {
  const authoredInput = { ...overrides };
  if (authoredInput.architecture === null) delete authoredInput.architecture;
  const authored = explicitFixtureConfig({
    paths: { source: "src", features: null, packages: null, tests: null, tsconfig: "tsconfig.json" },
    tools: {
      eslint: { enabled: true },
      typecheck: { enabled: true },
      knip: { enabled: true },
    },
    ...authoredInput,
  });
  const model = resolveRepositoryModel(authored);
  const application = model.applications.find(({ id }) => id === "client");
  // Stage descriptors operate on a scoped application projection. The persisted
  // fixture remains the canonical authored document returned by the helper.
  return {
    ...authored,
    root: "/repo",
    model,
    architecture: Object.hasOwn(overrides, "architecture")
      ? overrides.architecture === null ? null : application?.architecture ?? null
      : application?.architecture ?? null,
    paths: authored.tooling.paths,
    rules: authored.tooling.rules,
    tools: authored.tooling.tools,
    ignores: authored.tooling.ignores,
    testing: {
      ...(authored.applications.client.testing === null ? {} : { client: authored.applications.client.testing }),
      packages: authored.tooling.testing.packages,
    },
  };
};

describe("analysis stages", () => {
  it("selects type-locality with checks while keeping it independent of ESLint", () => {
    const typeLocality = { provider: "repoatlas", integration: "repository-check", rule: "type-locality" };
    const config = configFor({ tools: { eslint: { enabled: false }, typecheck: { enabled: true }, knip: { enabled: true } } });

    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--eslint-only"] }))
      .toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(typeLocality, { config, command: "lint", eslintArgs: ["--checks-only"] }))
      .toEqual({ enabled: true, selected: true });
    expect(stageExecutorState(typeLocality, { config, command: "check", eslintArgs: [] }))
      .toEqual({ enabled: true, selected: true });
  });

  it("attributes custom repository checks to lint-stage command selection", () => {
    const customCheck = { provider: "repoatlas", integration: "repository-check", rule: "custom-audit" };
    const config = configFor();

    expect(stageExecutorState(customCheck, { config, command: "lint", eslintArgs: ["--eslint-only"] }))
      .toEqual({ enabled: true, selected: false });
    expect(stageExecutorState(customCheck, { config, command: "lint", eslintArgs: ["--checks-only"] }))
      .toEqual({ enabled: true, selected: true });
  });

  it("aggregates provider outcomes in the canonical analysis and execution envelopes", async () => {
    const config = configFor();
    const executor = { provider: "example", integration: "native", rule: "custom-audit" };
    const diagnostic = { ruleId: "CUSTOM-001", severity: "warning", message: "custom stage ran" };
    const nodes = [
      { id: "$root", workspaceId: "$root", root: ".", owner: { kind: "repository" }, managed: true,
        manifestPath: "package.json", manifest: { name: "fixture" } },
      ...config.model.applications.map((app) => ({ id: app.workspaceId, workspaceId: app.workspaceId,
        root: app.root, owner: app.owner, managed: true, manifestPath: `${app.root}/package.json`,
        manifest: { name: `@fixture/${app.id}` } })),
    ];
    const inventory = { nodes, files: [], excluded: [], issues: [] };
    const graph = { apiVersion: "repoatlas.workspace-graph/v1", nodes, edges: [], manifests: [], projects: [],
      errors: [], unknown: [], prerequisites: [] };
    const operations = {
      fingerprint: vi.fn(() => "stable"),
      discover: vi.fn(() => inventory),
      discoverProjects: vi.fn(() => ({ projects: [], errors: [] })),
      observe: vi.fn(() => graph),
      evaluate: vi.fn(() => []),
      runTools: vi.fn(),
    };
    const context = { root: "/repo", config, command: "repo" };
    operations.runTools.mockResolvedValue({
      diagnostics: [diagnostic],
      errors: [],
      execution: [createExecutionRecord({ executor, status: "completed", scope: repositoryScope("Provider command outcome; analyzed paths are unknown.") })],
    });
    const result = await analyzeWorkspace(operations, context);

    expect(operations.runTools).toHaveBeenCalledTimes(1);
    expect(result.diagnostics).toEqual([diagnostic]);
    expect(result).toMatchObject({
      apiVersion: "repoatlas.analysis/v2",
      execution: { apiVersion: "repoatlas.execution/v2" },
      coverage: { apiVersion: "repoatlas.workspace-coverage/v1" },
    });
    expect(result.execution.records).toContainEqual(expect.objectContaining({ executor, status: "completed" }));
  });

});
