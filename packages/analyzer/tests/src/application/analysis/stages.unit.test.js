import { afterEach, describe, expect, it, vi } from "vitest";
import { explicitFixtureConfig } from "../../../support/explicit-fixture-config.js";
import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";

const { runLint } = vi.hoisted(() => ({ runLint: vi.fn() }));
vi.mock("#src/infrastructure/eslint/lint-runner.js", () => ({ runLint }));

import { analyzeWorkspace } from "@/application/analysis/analyze-workspace.js";
import {
  analysisStages,
  stageExecutorState,
  stageExecutors,
  stageSelected,
} from "@/application/analysis/stages.js";
import {
  createExecutionEvidence,
  createExecutionRecord,
  repositoryScope,
} from "@/application/analysis/execution-evidence.js";
import { repositoryControlCoverage } from "@/infrastructure/repository/control-coverage.js";
import { runProviderStage } from "@/infrastructure/repository/analysis-stage.js";
import { runLintStage } from "@/infrastructure/eslint/analysis-stage.js";

afterEach(() => {
  runLint.mockReset();
});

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
  it.each([
    ["check", ["lint", "type-locality", "workspace-graph", "port-adapter-relations", "react-platform", "reference-structure", "style-policy", "source-directory", "file-lines", "test-public-api", "library-dependencies", "typecheck", "dead-code"]],
    ["lint", ["lint", "type-locality", "workspace-graph", "port-adapter-relations"]],
    ["repo", ["lint", "type-locality", "workspace-graph", "port-adapter-relations", "react-platform", "reference-structure", "style-policy", "source-directory", "file-lines", "test-public-api", "library-dependencies"]],
    ["typecheck", ["typecheck"]],
    ["dead-code", ["dead-code"]],
  ])("selects the declared stages for %s", (command, expected) => {
    const context = { command, config: configFor() };
    expect(analysisStages.filter((stage) => stageSelected(stage, context)).map(({ id }) => id)).toEqual(expected);
  });

  it.each([
    { command: "check", enabled: true, eslintArgs: [], expectedCall: [] },
    { command: "lint", enabled: true, eslintArgs: ["--checks-only"], expectedCall: ["--checks-only"] },
    { command: "check", enabled: true, eslintArgs: ["--eslint-only"], expectedCall: ["--eslint-only"] },
    { command: "repo", enabled: true, eslintArgs: [], expectedCall: ["--checks-only"] },
    { command: "check", enabled: false, eslintArgs: [], expectedCall: ["--checks-only"] },
    { command: "check", enabled: false, eslintArgs: ["--eslint-only"], expectedCall: null },
  ])("preserves lint command and flag selection: $command, eslint=$enabled, args=$eslintArgs", ({ command, enabled, eslintArgs, expectedCall }) => {
    const stage = analysisStages.find(({ id }) => id === "lint");
    const config = configFor({ tools: { eslint: { enabled }, typecheck: { enabled: false }, knip: { enabled: false } } });
    const context = { root: "/repo", config, command, eslintArgs, registry: {}, workspace: { extension: { checks: [] } } };
    runLint.mockReturnValue({ diagnostics: [], errors: [], execution: [], results: [] });

    const result = runLintStage(stage, context, { write: vi.fn(), writeOutput: vi.fn() });

    const invocation = runLint.mock.calls[0]?.[0];
    expect(runLint.mock.calls).toHaveLength(expectedCall === null ? 0 : 1);
    expect(invocation?.eslintArgs ?? null).toEqual(expectedCall);
    expect(invocation?.executors ?? []).toEqual(expectedCall === null ? [] : stageExecutors(stage, config));
    expect(result.execution).toEqual([]);
  });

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

  it("omits disabled source-directory evidence and marks an enabled provider exception unknown", () => {
    const stage = analysisStages.find(({ id }) => id === "source-directory");
    const disabled = runProviderStage(stage, { root: "/repo", config: configFor({ rules: { "STRUCTURE-001": false } }) }, vi.fn(() => []));
    expect(disabled.execution).toEqual([]);

    const failed = runProviderStage(stage, { root: "/repo", config: configFor() }, () => { throw new Error("directory inspection failed"); });
    expect(failed).toMatchObject({
      errors: [{ stage: "source-directory", message: "directory inspection failed" }],
      diagnostics: [],
      execution: [{
        executor: { provider: "repoatlas", integration: "native", rule: "source-directory" },
        status: "failed",
        scope: { kind: "repository", paths: [], coverage: "unknown" },
        error: "directory inspection failed",
      }],
    });
  });

  it.each([null, undefined, {}])("isolates an invalid provider result %s as a stage failure", (value) => {
    const stage = analysisStages.find(({ id }) => id === "file-lines");
    const result = runProviderStage(stage, { root: "/repo", config: configFor() }, () => value);
    expect(result.diagnostics).toEqual([]);
    expect(result.errors).toEqual([{ stage: "file-lines", message: "Provider file-lines did not return diagnostics." }]);
    expect(result.execution).toEqual([expect.objectContaining({ status: "failed", scope: expect.objectContaining({ coverage: "unknown", paths: [] }) })]);
  });

  it("records each enabled native executor once without mutating an external ledger", () => {
    const stage = analysisStages.find(({ id }) => id === "client-testing");
    const config = configFor({ rules: Object.fromEntries([
      ["TEST-005", true], ["TEST-008", true], ["TEST-007", false], ["STRUCTURE-003", false],
      ["DEPS-008", false], ["DEPS-009", false], ["DEPS-010", false], ["DEPS-011", false], ["DEPS-012", false], ["DEPS-014", false],
    ]) });
    const ledger = { records: [] };
    const diagnostic = { ruleId: "TEST-005", severity: "warning", message: "fixture finding" };
    const context = { root: "/repo", config, ledger };
    const result = runProviderStage(stage, context, () => [diagnostic]);

    expect(result.diagnostics).toEqual([diagnostic]);
    expect(result.execution.map(({ executor, ruleId, status }) => ({ executor, ruleId, status }))).toEqual([
      { executor: { provider: "repoatlas", integration: "native", rule: "client-test-layout" }, ruleId: "TEST-005", status: "completed" },
      { executor: { provider: "repoatlas", integration: "native", rule: "client-test-layout" }, ruleId: "TEST-008", status: "completed" },
    ]);
    expect(ledger.records).toEqual([]);

    const failed = runProviderStage(stage, context, () => { throw new Error("client test inspection failed"); });
    expect(failed.execution).toHaveLength(2);
    expect(failed.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: "failed", scope: { kind: "paths", paths: [], coverage: "unknown", description: expect.any(String) } }),
      expect.objectContaining({ status: "failed", scope: { kind: "paths", paths: [], coverage: "unknown", description: expect.any(String) } }),
    ]));
    expect(failed.diagnostics).toEqual([]);
    expect(failed.errors).toEqual([{ stage: "client-testing", message: "client test inspection failed" }]);
    expect(ledger.records).toEqual([]);
  });

  it("attributes provider path evidence to the public rule that reported it", () => {
    const stage = analysisStages.find(({ id }) => id === "style-policy");
    const config = configFor({ rules: Object.fromEntries([
      "STYLE-001", "STYLE-002", "STYLE-003", "STYLE-004", "STYLE-005", "STYLE-006",
      "BOUNDARY-003", "BOUNDARY-005", "BOUNDARY-007", "BOUNDARY-009", "BOUNDARY-019", "BOUNDARY-020", "BOUNDARY-021", "BOUNDARY-022", "BOUNDARY-023",
    ].map((ruleId) => [ruleId, false]).concat([["STYLE-001", true]])) });
    const result = runProviderStage(stage, { root: "/repo", config }, (evidence) => {
      evidence["STYLE-001"] = { paths: ["src/shared/ui/styles/globals.css"], coverage: "observed" };
      return [];
    });

    expect(result.execution).toEqual([expect.objectContaining({
      ruleId: "STYLE-001",
      status: "completed",
      scope: expect.objectContaining({ kind: "paths", paths: ["src/shared/ui/styles/globals.css"], coverage: "observed" }),
    })]);
  });

  it("keeps style rules unknown when a selected stage has no architecture observations", () => {
    const stage = analysisStages.find(({ id }) => id === "style-policy");
    const config = configFor({ architecture: null });
    const result = runProviderStage(stage, { root: "/repo", config }, () => []);

    expect(result.execution).not.toHaveLength(0);
    expect(result.execution.every(({ scope }) => scope.coverage === "unknown" && scope.paths.length === 0)).toBe(true);
    const coverage = repositoryControlCoverage({
      config,
      rules: ["STYLE-001"],
      path: "src/features/orders/ui/components/OrderCard.module.css",
      command: "repo",
      execution: createExecutionEvidence(result.execution),
    });
    expect(coverage.rules[0].status).toBe("unknown");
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

  it("hands legacy layout rule executors to the testing-system stage when declared", () => {
    const stage = analysisStages.find(({ id }) => id === "client-testing");
    const executors = stageExecutors(stage, { rules: {}, testingSystem: {} });

    expect(executors.some(({ rule }) => rule === "client-test-layout")).toBe(false);
    expect(executors.some(({ rule }) => rule === "client-test-required-files")).toBe(true);
  });
});
