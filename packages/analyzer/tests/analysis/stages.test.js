import { afterEach, describe, expect, it, vi } from "vitest";
import { explicitFixtureConfig } from "../support/explicit-fixture-config.js";

const { runLint } = vi.hoisted(() => ({ runLint: vi.fn() }));
vi.mock("#src/infrastructure/eslint/lint-runner.js", () => ({ runLint }));

import { analyzeRepository } from "@/application/analysis/analyze-repository.js";
import {
  analysisStages,
  availableStageExecutors,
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

const configFor = (overrides = {}) => explicitFixtureConfig({
  architecture: null,
  paths: { source: "src", features: null, packages: null, tests: null, tsconfig: null },
  tools: {
    eslint: { enabled: true },
    typecheck: { enabled: true },
    knip: { enabled: true },
  },
  ...overrides,
});

describe("analysis stages", () => {
  it.each([
    ["check", ["lint", "react-platform", "reference-structure", "style-policy", "source-directory", "file-lines", "test-public-api", "library-dependencies", "typecheck", "dead-code"]],
    ["lint", ["lint"]],
    ["repo", ["lint", "react-platform", "reference-structure", "style-policy", "source-directory", "file-lines", "test-public-api", "library-dependencies"]],
    ["typecheck", ["typecheck"]],
    ["dead-code", ["dead-code"]],
  ])("selects the historical stages for %s", (command, expected) => {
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

    if (expectedCall === null) {
      expect(runLint).not.toHaveBeenCalled();
      expect(result.execution).toEqual([]);
    } else {
      expect(runLint).toHaveBeenCalledTimes(1);
      expect(runLint.mock.calls[0][0].eslintArgs).toEqual(expectedCall);
      expect(runLint.mock.calls[0][0].executors).toEqual(stageExecutors(stage, config));
    }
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
      ["TEST-005", true], ["TEST-006", true], ["TEST-007", false], ["STRUCTURE-003", false],
      ["DEPS-008", false], ["DEPS-009", false], ["DEPS-010", false], ["DEPS-011", false], ["DEPS-012", false], ["DEPS-014", false],
    ]) });
    const ledger = { records: [] };
    const diagnostic = { ruleId: "TEST-005", severity: "warning", message: "fixture finding" };
    const context = { root: "/repo", config, ledger };
    const result = runProviderStage(stage, context, () => [diagnostic]);

    expect(result.diagnostics).toEqual([diagnostic]);
    expect(result.execution.map(({ executor, ruleId, status }) => ({ executor, ruleId, status }))).toEqual([
      { executor: { provider: "repoatlas", integration: "native", rule: "client-test-layout" }, ruleId: "TEST-005", status: "completed" },
      { executor: { provider: "repoatlas", integration: "native", rule: "client-test-layout" }, ruleId: "TEST-006", status: "completed" },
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

  it("derives availability from injected stages and runs them through application orchestration", async () => {
    const config = configFor();
    const executor = { provider: "example", integration: "native", rule: "custom-audit" };
    const diagnostic = { ruleId: "CUSTOM-001", severity: "warning", message: "custom stage ran" };
    const customStage = {
      id: "custom-audit",
      commands: ["repo"],
      executors: [executor],
      run: vi.fn(async () => ({
        diagnostics: [diagnostic],
        errors: [],
        execution: [createExecutionRecord({ executor, status: "completed", scope: repositoryScope("Custom audit command outcome; analyzed paths are unknown.") })],
      })),
    };
    const stages = [customStage];
    expect(availableStageExecutors(stages)).toEqual([executor]);
    const coverage = repositoryControlCoverage({ config, stages,
      registry: { custom: { audit: { code: "CUSTOM-001", executors: [executor] } } },
    });
    expect(coverage.rules[0].executors[0].availability).toBe("available");
    expect(repositoryControlCoverage({ config,
      registry: { custom: { audit: { code: "CUSTOM-001", executors: [executor] } } },
    }).rules[0].executors[0].availability).toBe("unknown");

    const ruleApplications = { apiVersion: "repoatlas.rule-applications/v1", applications: [] };
    const resolveRuleApplications = vi.fn(() => ruleApplications);
    const coverageProjection = vi.fn(() => ({ status: "recorded" }));
    const result = await analyzeRepository({
      createResolverContext: () => ({}),
      resolveRepositoryRoot: (root) => root,
      loadConfig: () => config,
      validateRepositoryLayout: () => [],
      loadWorkspaceCustomization: async () => ({ extension: { registry: {}, checks: [] } }),
      repositoryControlCoverage: coverageProjection,
      resolveRuleApplications,
      stages,
    }, { root: "/repo", command: "repo", eslintArgs: ["--checks-only"] });

    expect(customStage.run).toHaveBeenCalledTimes(1);
    expect(resolveRuleApplications).toHaveBeenCalledTimes(1);
    expect(customStage.run.mock.calls[0][0].ruleApplications).toBe(ruleApplications);
    expect(result.diagnostics).toEqual([diagnostic]);
    expect(result.execution.records).toHaveLength(1);
    expect(result.execution.records[0].executor).toEqual(executor);
    expect(coverageProjection.mock.calls[0][0].eslintArgs).toEqual(["--checks-only"]);
    expect(coverageProjection.mock.calls[0][0].stages).toBe(stages);
  });
});
