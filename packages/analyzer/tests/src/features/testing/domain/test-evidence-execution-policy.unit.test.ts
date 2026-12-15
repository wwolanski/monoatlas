import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { evaluateVitestExecutionPolicy } from "#src/features/testing/domain/test-evidence-policy.js";
import { aggregateRuntimeRuns, latestTestRunGroup } from "#src/features/testing/domain/test-evidence.js";
import type { RuntimeEvidence, TestExecutionBudgetEvidence, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

const fingerprint = "a".repeat(64);
const owner = testingOwner({ owner: "application:client", ownerKind: "application" });
const variant = { id: "linux", required: true, project: "client", platform: "any" as const, shards: ["default"] };
const environmentPolicy = { environmentProof: "project" as const, maxWorkers: 2, maxConcurrency: 3, budget: null };
const baseSuite = testingSuite({ id: "client-tests", owner: owner.owner, runner: "vitest", runnerVersion: "5.1.2", environment: "node", variants: [variant] });
const system: TestingSystemModel = { apiVersion: "monoatlas.testing-system/v3", convention: "owner-mirror/v1", vitestPolicy: null,
  owners: [owner], suites: [{ ...baseSuite, executionPolicy: environmentPolicy }], gates: [], requirements: [], quarantine: [], deviations: [] };
const suite = system.suites[0];
type ProfileV2 = Extract<VitestExecutionProfileEvidence, { schemaVersion: 2 }>;

function profile(overrides: Partial<ProfileV2> = {}): ProfileV2 {
  return { schemaVersion: 2, identity: { runId: "run-1", suiteId: suite.id, variantId: variant.id, shard: "default", projectId: "client" },
    inputFingerprint: fingerprint, runnerVersion: suite.runnerVersion, adapterVersion: "1.0.0",
    settings: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: 2, maxConcurrency: 3 },
    coverageMode: "none", complete: true, environment: { declared: "node", project: { value: "node", source: "project" }, observation: "complete", modules: [] },
    ...overrides };
}

function budget(overrides: Partial<TestExecutionBudgetEvidence> = {}): TestExecutionBudgetEvidence {
  return { schemaVersion: 1, identity: { runId: "run-1", suiteId: suite.id, variantId: variant.id, shard: "default", projectId: "client" },
    budget: null,
    decision: { status: "resolved", maxWorkers: 2, maxConcurrency: 3,
      limits: { cpu: 4, memory: 4, policy: 2, user: null, ci: null }, sources: ["policy"], warnings: [] },
    applied: { maxWorkers: 2, maxConcurrency: 3 }, ...overrides };
}

function run({ executionProfile = profile(), executionBudget = budget(), runner = "vitest", selectedFiles = [], moduleEnvironments = [] }: {
  executionProfile?: ProfileV2 | null; executionBudget?: TestExecutionBudgetEvidence | null;
  runner?: string; selectedFiles?: string[]; moduleEnvironments?: { moduleId: string; environment: string | null }[];
} = {}): RuntimeEvidence {
  const resolvedSuite = { ...suite, runner };
  const resolvedProfile = executionProfile && moduleEnvironments.length
    ? { ...executionProfile, environment: { ...executionProfile.environment, modules: moduleEnvironments } } : executionProfile;
  return { apiVersion: "monoatlas.test-run/v1", suiteId: resolvedSuite.id, variantId: variant.id, runId: "run-1", runGroupId: "group-1",
    scope: { suiteId: resolvedSuite.id, variantId: variant.id, shard: "default" }, runner: { id: runner, version: resolvedSuite.runnerVersion },
    execution: { status: "completed", startedAt: "2026-12-01T10:00:00Z", finishedAt: "2026-12-01T10:00:01Z" },
    fingerprint: { sha256: fingerprint }, trust: { status: "local" },
    ...(resolvedProfile ? { executionProfile: resolvedProfile } : {}), ...(executionBudget ? { executionBudget } : {}),
    ...(selectedFiles.length ? { discovery: { level: "files", selectedFiles, cases: [] } } : {}) };
}

const expectedFingerprints = { [`${suite.id}:${variant.id}`]: { sha256: fingerprint } };

describe("v3 test execution evidence", () => {
  it("proves the declared project environment and distinguishes a mismatch from absent module proof", () => {
    const pass = evaluateVitestExecutionPolicy({ system, runs: [run()], expectedFingerprints });
    expect(pass.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "observed", passed: true });

    const projectOnly = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: profile({
      environment: { declared: "node", project: { value: "node", source: "default" }, observation: "unavailable", modules: [] },
    }) })], expectedFingerprints });
    expect(projectOnly.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "observed", passed: true });

    const mismatch = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: profile({
      environment: { declared: "node", project: { value: "jsdom", source: "project" }, observation: "complete", modules: [] },
    }) })], expectedFingerprints });
    expect(mismatch.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "violation", passed: false, observed: "jsdom" });

    const legacy = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: null })], expectedFingerprints });
    expect(legacy.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "unavailable", reason: "missing-execution-profile" });
  });

  it("requires module observation for every selected file, including files with no discovered cases", () => {
    const moduleSystem: TestingSystemModel = { ...system, suites: [{ ...suite, executionPolicy: { ...environmentPolicy, environmentProof: "module" } }] };
    const missing = evaluateVitestExecutionPolicy({ system: moduleSystem,
      runs: [run({ selectedFiles: ["a.test.ts", "empty.test.ts"], moduleEnvironments: [{ moduleId: "a.test.ts", environment: "node" }] })], expectedFingerprints });
    expect(missing.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "unavailable", reason: "missing-module-environment" });

    const complete = evaluateVitestExecutionPolicy({ system: moduleSystem,
      runs: [run({ selectedFiles: ["a.test.ts", "empty.test.ts"], moduleEnvironments: [
        { moduleId: "a.test.ts", environment: "node" }, { moduleId: "empty.test.ts", environment: "node" },
      ] })], expectedFingerprints });
    expect(complete.findings.find(({ ruleId }) => ruleId === "TEST-053")).toMatchObject({ status: "observed", passed: true });
  });

  it("checks applied and Vitest resolved worker and concurrency settings against receipt and policy", () => {
    const passing = evaluateVitestExecutionPolicy({ system, runs: [run()], expectedFingerprints });
    expect(passing.findings.filter(({ ruleId }) => ruleId === "TEST-054" || ruleId === "TEST-055")).toEqual([
      expect.objectContaining({ ruleId: "TEST-054", status: "observed", passed: true }),
      expect.objectContaining({ ruleId: "TEST-055", status: "observed", passed: true }),
    ]);

    const aboveLimit = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: profile({
      settings: { ...profile().settings, maxWorkers: 4 },
    }) })], expectedFingerprints });
    expect(aboveLimit.findings.find(({ ruleId }) => ruleId === "TEST-054")).toMatchObject({ status: "violation", reason: "worker-limit-exceeded" });

    const concurrencyAboveLimit = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: profile({
      settings: { ...profile().settings, maxConcurrency: 4 },
    }) })], expectedFingerprints });
    expect(concurrencyAboveLimit.findings.find(({ ruleId }) => ruleId === "TEST-055"))
      .toMatchObject({ status: "violation", reason: "concurrency-limit-exceeded" });

    const settingMissing = evaluateVitestExecutionPolicy({ system, runs: [run({ executionProfile: profile({
      settings: { ...profile().settings, maxConcurrency: null },
    }) })], expectedFingerprints });
    expect(settingMissing.findings.find(({ ruleId }) => ruleId === "TEST-055"))
      .toMatchObject({ status: "unavailable", reason: "missing-profile-setting:maxConcurrency" });

    const missing = evaluateVitestExecutionPolicy({ system, runs: [run({ executionBudget: null })], expectedFingerprints });
    expect(missing.findings.find(({ ruleId }) => ruleId === "TEST-054")).toMatchObject({ status: "unavailable", reason: "missing-budget-receipt" });
  });

  it("rejects a budget receipt whose resolved workers exceed a host or memory cap", () => {
    const policyBudget = { reserveCpu: 1, reserveMiB: 512, workerMiB: 1024 };
    const budgetSystem: TestingSystemModel = { ...system, suites: [{ ...suite, executionPolicy: { ...environmentPolicy, maxWorkers: null, budget: policyBudget } }] };
    const receipt = budget({ budget: policyBudget, decision: { status: "resolved", maxWorkers: 4, maxConcurrency: 3,
      limits: { cpu: 1, memory: 2, policy: null, user: null, ci: null }, sources: ["cpu"], warnings: [] },
      applied: { maxWorkers: 4, maxConcurrency: 3 } });
    const evidence = run({ executionBudget: receipt, executionProfile: profile({ settings: { ...profile().settings, maxWorkers: 4 } }) });
    const result = evaluateVitestExecutionPolicy({ system: budgetSystem, runs: [evidence], expectedFingerprints });
    expect(result.findings.find(({ ruleId }) => ruleId === "TEST-054")).toMatchObject({ status: "violation", reason: "worker-limit-exceeded" });
  });

  it.each(["node-test", "playwright"] as const)("evaluates declared worker limits for %s without Vitest profiles", (runner) => {
    const workerSuite = { ...baseSuite, runner, executionPolicy: { environmentProof: "none" as const, maxWorkers: 2, maxConcurrency: null, budget: null } };
    const workerSystem: TestingSystemModel = { ...system, suites: [workerSuite] };
    const receipt = budget({ applied: { maxWorkers: 2, maxConcurrency: null }, decision: { ...budget().decision, maxConcurrency: null } });
    const evidence = run({ runner, executionProfile: null, executionBudget: receipt });
    const result = evaluateVitestExecutionPolicy({ system: workerSystem, runs: [evidence], expectedFingerprints });
    expect(result.findings.find(({ ruleId }) => ruleId === "TEST-054")).toMatchObject({ status: "observed", passed: true });
  });

  it("honors per-suite execution rule controls", () => {
    const result = evaluateVitestExecutionPolicy({ system, runs: [run()], expectedFingerprints,
      enabledRuleIds: { [suite.id]: ["TEST-053"] } });
    expect(result.findings.map(({ ruleId }) => ruleId)).toEqual(["TEST-053"]);
  });
});

describe("run group identity safety", () => {
  const base: RuntimeEvidence = { apiVersion: "monoatlas.test-run/v1", runId: "run-1", runGroupId: "group-1", runner: { id: "vitest", version: "5.1.2" },
    scope: { suiteId: suite.id, variantId: variant.id, shard: "default" }, fingerprint: { sha256: fingerprint },
    execution: { status: "completed", finishedAt: "2026-12-01T10:00:01Z" } };

  it("accepts root-only or scope-only suite identity and rejects conflicting or missing identity", () => {
    expect(aggregateRuntimeRuns([base], suite.id, variant.id)).not.toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, suiteId: null, variantId: null }], suite.id, variant.id)).not.toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, suiteId: suite.id, variantId: variant.id, scope: undefined }], suite.id, variant.id)).not.toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, suiteId: "another-suite" }], suite.id, variant.id)).toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, scope: undefined }], suite.id, variant.id)).toBeNull();
  });

  it("keeps identity-less receipts separate and rejects empty group IDs, duplicate run IDs, and ungrouped shards", () => {
    const unidentified = [{ ...base, runId: undefined, runGroupId: undefined, finishedAt: "2026-12-01T10:00:01Z" },
      { ...base, runId: undefined, runGroupId: undefined, finishedAt: "2026-12-01T10:00:02Z" }];
    expect(latestTestRunGroup(unidentified, suite.id, variant.id, { sha256: fingerprint })).toHaveLength(1);
    expect(aggregateRuntimeRuns([{ ...base, runGroupId: "" }], suite.id, variant.id)).toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, scope: { ...base.scope, shard: "1/2" } },
      { ...base, runId: "run-2", runGroupId: undefined, scope: { ...base.scope, shard: "2/2" } }], suite.id, variant.id)).toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, runGroupId: undefined, scope: { ...base.scope, shard: "1/2" } },
      { ...base, runId: "run-2", runGroupId: undefined, scope: { ...base.scope, shard: "2/2" } }], suite.id, variant.id)).toBeNull();
    expect(aggregateRuntimeRuns([{ ...base, scope: { ...base.scope, shard: "1/2" } },
      { ...base, runId: "run-2", scope: { ...base.scope, shard: "1/2" } }], suite.id, variant.id)).toBeNull();
  });

  it("keeps a fingerprint-conflicting receipt in its selected group so aggregation cannot hide it", () => {
    const conflicting = [{ ...base, scope: { ...base.scope, shard: "1/2" } },
      { ...base, runId: "run-2", scope: { ...base.scope, shard: "2/2" }, fingerprint: { sha256: "b".repeat(64) } }];
    const selected = latestTestRunGroup(conflicting, suite.id, variant.id, { sha256: fingerprint });
    expect(selected).toHaveLength(2);
    expect(aggregateRuntimeRuns(selected, suite.id, variant.id)).toBeNull();
  });

  it("does not map an unknown run API version to v1", () => {
    expect(aggregateRuntimeRuns([{ ...base, apiVersion: "monoatlas.test-run/v9" }], suite.id, variant.id)).toBeNull();
  });
});
