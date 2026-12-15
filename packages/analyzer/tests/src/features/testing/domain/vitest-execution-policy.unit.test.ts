/**
 * @scenario-id vitest-execution-policy-runtime
 * @targets package:analyzer#responsibility:src/features/testing/domain
 * @scenario Runtime Vitest profiles prove the declared execution policy for each selected project and shard.
 * @flow Resolve v2 policy → select the latest trusted run group → validate profile scope and freshness → assess rule settings.
 * @expect Missing, stale, malformed, or mismatched profiles never prove the execution policy.
 */
import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { evaluateVitestExecutionPolicy } from "#src/features/testing/domain/test-evidence-policy.js";
import type { RuntimeEvidence, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

const fingerprint = "a".repeat(64);
const owner = testingOwner({ owner: "application:client", ownerKind: "application" });
const variant = { id: "linux", required: true, project: "client", platform: "any" as const, shards: ["1/2", "2/2"] };
const suite = testingSuite({ id: "client-vitest", owner: owner.owner, runner: "vitest", runnerVersion: "5.1.2", variants: [variant] });
const policy = { scope: "all-managed-vitest" as const,
  execution: { pool: "forks" as const, isolate: true as const, fileParallelism: true as const, sequenceConcurrent: false as const },
  nestedAnalysis: { matlasCheckMaxWorkers: 2 } };
const system: TestingSystemModel = { apiVersion: "monoatlas.testing-system/v2", convention: "owner-mirror/v1", vitestPolicy: policy,
  owners: [owner], suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [] };
const compliantSettings = { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: 2, maxConcurrency: 5 };

function profile({ runId, shard, projectId = "client", inputFingerprint = fingerprint, settings = compliantSettings,
  complete = true, overrides = {} }: {
  runId: string; shard: string; projectId?: string | null; inputFingerprint?: string | null;
  settings?: VitestExecutionProfileEvidence["settings"]; complete?: boolean;
  overrides?: Partial<Extract<VitestExecutionProfileEvidence, { schemaVersion: 1 }>>;
}): Extract<VitestExecutionProfileEvidence, { schemaVersion: 1 }> {
  return { schemaVersion: 1, identity: { runId, suiteId: suite.id, variantId: variant.id, shard, projectId }, inputFingerprint,
    runnerVersion: suite.runnerVersion, adapterVersion: "1.0.0", settings, coverageMode: "none", complete, ...overrides };
}

function run({ shard, runId = `run-${shard}`, group = "current", projectId = "client", settings = compliantSettings,
  includeProfile = true, inputFingerprint = fingerprint, runFingerprint = fingerprint, complete = true, overrides = {} }: {
  shard: string; runId?: string; group?: string; projectId?: string | null; settings?: VitestExecutionProfileEvidence["settings"];
  includeProfile?: boolean; inputFingerprint?: string | null; runFingerprint?: string; complete?: boolean;
  overrides?: Partial<Extract<VitestExecutionProfileEvidence, { schemaVersion: 1 }>>;
}): RuntimeEvidence {
  const executionProfile = includeProfile ? profile({ runId, shard, projectId, settings, inputFingerprint, complete, overrides }) : undefined;
  return { apiVersion: "monoatlas.test-run/v1", runId, runGroupId: group, suiteId: suite.id, variantId: variant.id,
    scope: { suiteId: suite.id, variantId: variant.id, shard }, fingerprint: { value: runFingerprint }, trust: { status: "local" },
    execution: { status: "completed", startedAt: "2026-12-01T10:00:00Z", finishedAt: `2026-12-01T10:00:0${shard === "2/2" ? "2" : "1"}Z` },
    ...(executionProfile ? { executionProfile } : {}) };
}

const expectedFingerprints = { [`${suite.id}:${variant.id}`]: { value: fingerprint } };

describe("Vitest runtime execution policy", () => {
  it("requires one complete, current profile for every declared shard", () => {
    const result = evaluateVitestExecutionPolicy({ system, runs: [run({ shard: "1/2" }), run({ shard: "2/2" })], expectedFingerprints });
    expect(result).toMatchObject({ status: "passed", passed: true });
    expect(result.findings).toHaveLength(8);
    expect(result.findings.map(({ message }) => message).join(" ")).not.toMatch(/rerun|run this variant|set (?:pool|isolate|fileParallelism|sequence)/i);
    expect(result.findings.every((finding) => finding.passed === true)).toBe(true);
  });

  it.each([
    ["TEST-046", "isolate", { ...compliantSettings, isolate: false }, "failed"],
    ["TEST-047", "fileParallelism", { ...compliantSettings, fileParallelism: false }, "warning"],
    ["TEST-048", "pool", { ...compliantSettings, pool: "threads" }, "failed"],
    ["TEST-049", "sequenceConcurrent", { ...compliantSettings, sequenceConcurrent: true }, "failed"],
  ] as const)("evaluates %s independently and reports the observed %s value", (ruleId, field, settings, status) => {
    const result = evaluateVitestExecutionPolicy({ system, runs: [run({ shard: "1/2", settings }), run({ shard: "2/2", settings })], expectedFingerprints });
    expect(result.status).toBe(status);
    const finding = result.findings.find((entry) => entry.ruleId === ruleId);
    expect(finding).toMatchObject({ status: "violation", passed: false, expected: policy.execution[field], observed: settings[field] });
    expect(finding?.message).toContain(`${field} was ${JSON.stringify(settings[field])}`);
    const option = field === "sequenceConcurrent" ? "sequence.concurrent" : field;
    expect(finding?.message).toContain(`Set ${option} to ${JSON.stringify(policy.execution[field])}`);
  });

  it("returns insufficient for missing or incomplete profiles and stale for old inputs", () => {
    const missing = evaluateVitestExecutionPolicy({ system, runs: [run({ shard: "1/2", includeProfile: false }), run({ shard: "2/2" })], expectedFingerprints });
    expect(missing.status).toBe("insufficient");
    expect(missing.findings.filter(({ shard }) => shard === "1/2").every(({ reason }) => reason === "missing-execution-profile")).toBe(true);

    const incomplete = evaluateVitestExecutionPolicy({ system, runs: [run({ shard: "1/2", complete: false }), run({ shard: "2/2" })], expectedFingerprints });
    expect(incomplete.status).toBe("insufficient");

    const stale = evaluateVitestExecutionPolicy({ system, runs: [run({ shard: "1/2", inputFingerprint: "b".repeat(64) }), run({ shard: "2/2" })], expectedFingerprints });
    expect(stale.status).toBe("stale");
    expect(stale.findings.filter(({ shard }) => shard === "1/2").every(({ status }) => status === "stale")).toBe(true);
  });

  it("validates project identities, permits multiple projects, and never joins run IDs by delimiters", () => {
    const multipleProjects: TestingSystemModel = { ...system, suites: [{ ...suite, variants: [{ ...variant, project: null, shards: ["default"] }] }] };
    const projectProfile = (projectId: string) => profile({ runId: "run,with,commas", shard: "default", projectId });
    const multiProjectRun: RuntimeEvidence = { ...run({ shard: "default", runId: "run,with,commas" }), executionProfile: undefined,
      executionProfiles: [projectProfile("client-a"), projectProfile("client-b")],
      discovery: { level: "cases", selectedFiles: [], cases: [{ id: "a", file: "a.test.ts", project: "client-a" }, { id: "b", file: "b.test.ts", project: "client-b" }] } };
    const multiProject = evaluateVitestExecutionPolicy({ system: multipleProjects, runs: [multiProjectRun],
      expectedFingerprints: { [`${suite.id}:${variant.id}`]: { value: fingerprint } } });
    expect(multiProject.status).toBe("passed");
    expect(new Set(multiProject.findings.map(({ projectId }) => projectId))).toEqual(new Set(["client-a", "client-b"]));

    const badIdentity: RuntimeEvidence = { ...run({ shard: "1/2" }), executionProfile: profile({ runId: "another-run", shard: "1/2" }) };
    const mismatch = evaluateVitestExecutionPolicy({ system, runs: [badIdentity, run({ shard: "2/2" })], expectedFingerprints });
    expect(mismatch.status).toBe("execution-error");
    expect(mismatch.findings.some(({ reason }) => reason === "run-identity-mismatch")).toBe(true);
  });

  it("uses the latest complete run group and restricts a single run to selected variants", () => {
    const old = [run({ shard: "1/2", group: "old", inputFingerprint: "b".repeat(64), runFingerprint: "b".repeat(64) }),
      run({ shard: "2/2", group: "old", inputFingerprint: "b".repeat(64), runFingerprint: "b".repeat(64) })];
    const latestIncomplete = run({ shard: "1/2", group: "current" });
    const latest = evaluateVitestExecutionPolicy({ system, runs: [...old, latestIncomplete], expectedFingerprints });
    expect(latest.status).toBe("insufficient");
    expect(latest.findings.some(({ reason }) => reason === "missing-execution-profile")).toBe(true);

    const multiVariant: TestingSystemModel = { ...system, suites: [{ ...suite, variants: [variant, { ...variant, id: "windows", shards: ["default"] }] }] };
    const selected = evaluateVitestExecutionPolicy({ system: multiVariant, runs: [run({ shard: "1/2" }), run({ shard: "2/2" })],
      expectedFingerprints, targets: [{ suiteId: suite.id, variantId: variant.id }] });
    expect(selected.status).toBe("passed");
    expect(selected.findings.every(({ variantId }) => variantId === variant.id)).toBe(true);
  });

  it("does not require missing profile fields when every policy rule is disabled", () => {
    const result = evaluateVitestExecutionPolicy({ system, runs: [], enabledRuleIds: { [suite.id]: [] } });
    expect(result).toMatchObject({ status: "not-applicable", passed: true, findings: [] });
  });
});
