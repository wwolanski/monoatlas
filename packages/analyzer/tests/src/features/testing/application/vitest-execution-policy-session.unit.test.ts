/**
 * @scenario-id vitest-policy-controlled-session
 * @targets package:analyzer#responsibility:src/features/testing/application
 * @scenario Test sessions combine Vitest profile evidence with configured rule severity.
 * @flow Run one managed variant → persist its profile → assess policy findings → apply rule severity to the operation outcome.
 * @expect Error findings fail the operation, warning findings do not, and disabled rules do not require profile fields.
 */
import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import type { VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

const root = "/repository";
const fingerprintValue = "a".repeat(64);
const fingerprint = { algorithm: "sha256" as const, value: fingerprintValue, inputs: [] };
const owner = testingOwner({ owner: "application:client", ownerKind: "application" });
const variant = { id: "linux", required: true, project: null, platform: "any" as const, shards: [] };
const suite = testingSuite({ id: "client-vitest", owner: owner.owner, runner: "vitest", runnerVersion: "5.1.2", variants: [variant],
  requiredCapabilities: [], files: { include: ["tests/*.test.ts"], exclude: [] } });
const policy = { scope: "all-managed-vitest" as const,
  execution: { pool: "forks" as const, isolate: true as const, fileParallelism: true as const, sequenceConcurrent: false as const },
  nestedAnalysis: { matlasCheckMaxWorkers: 2 } };
const system: TestingSystemModel = { apiVersion: "monoatlas.testing-system/v2", convention: "owner-mirror/v1", vitestPolicy: policy,
  owners: [owner], suites: [suite], gates: [], requirements: [], quarantine: [], deviations: [] };
const settings = { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false, maxWorkers: 2, maxConcurrency: 5 };

function session({ settings: observedSettings = settings, includeProfile = true, configRules = {}, variants = [variant] }: {
  settings?: VitestExecutionProfileEvidence["settings"]; includeProfile?: boolean; configRules?: object; variants?: typeof variant[];
} = {}) {
  const activeSuite = { ...suite, variants };
  const systemModel: TestingSystemModel = { ...system, suites: [activeSuite], gates: [{ id: "ci", scopeOwners: [owner.owner],
    requiredSuites: [{ suite: suite.id, variants: variants.map(({id}) => id) }], requiredCapabilities: [],
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }] };
  const savedRuns: Array<Parameters<NonNullable<Parameters<typeof createTestingUseCases>[0]["evidenceStore"]>["save"]>[1]> = [];
  let runCount = 0;
  const files = [{ path: "tests/a.unit.test.ts", owner: owner.owner, role: "test", executable: true }];
  const api = createTestingUseCases({
    resolveSystem: () => ({ testingSystem: systemModel }),
    repository: {
      inventory: () => files,
      fingerprint: () => fingerprint,
      checkpoint: (_repositoryRoot, _testingSystem, _requests, selectedRequests) => ({
        generation: "current", generationFingerprint: { value: "current" }, fingerprints: selectedRequests.map(() => fingerprint),
      }),
      prepare: () => ({ files, staticResult: { status: "observed", findings: [] } }),
    },
    runner: {
      discoverTestSuite: () => { throw new Error("Discovery is not expected in this test."); },
      runTestSuite: (request) => {
        const runId = `run-${++runCount}`;
        const executionProfile: VitestExecutionProfileEvidence = { schemaVersion: 1,
          identity: { runId, suiteId: suite.id, variantId: request.variant.id, shard: "default", projectId: null },
          inputFingerprint: fingerprintValue, runnerVersion: suite.runnerVersion, adapterVersion: "1.0.0", settings: observedSettings,
          coverageMode: "none", complete: true };
        return {
        apiVersion: "monoatlas.test-run/v1", runId, runner: { id: "vitest", version: suite.runnerVersion },
        scope: { suiteId: suite.id, variantId: request.variant.id, shard: "default" }, fingerprint: request.expectedFingerprint,
        observedFingerprint: { value: fingerprintValue, inputs: [] }, inputsUnchanged: true,
        execution: { status: "completed", result: "passed", startedAt: "2026-12-01T10:00:00Z", finishedAt: `2026-12-01T10:00:0${runCount}Z` },
        discovery: { level: "cases", selectedFiles: ["tests/a.unit.test.ts"], expectedFiles: ["tests/a.unit.test.ts"],
          cases: [{ id: "case-a", file: "tests/a.unit.test.ts" }] },
        attempts: [{ caseId: "case-a", file: "tests/a.unit.test.ts", attempt: 1, status: "passed" }], errors: [],
        ...(includeProfile ? { executionProfile } : {}),
      };
      },
    },
    evidenceStore: { save: (_repositoryRoot, receipt) => { savedRuns.push(receipt); }, read: () => savedRuns },
  });
  const input = { root, suiteId: suite.id, ...(variants.length === 1 ? { variantId: variants[0].id } : {}),
    config: { tooling: { rules: configRules }, model: { applications: [] } } };
  return { api, input, gateInput: { ...input, gateId: "ci" }, run: () => api.run(input), savedRuns, calls: () => runCount };
}

describe("Vitest policy results in test sessions", () => {
  it("keeps TEST-047 file parallelism at warning severity by default", async () => {
    const result = await session({ settings: { ...settings, fileParallelism: false } }).run();
    expect(result).toMatchObject({ status: "passed", passed: true, exitCode: 0 });
    expect(result.vitestExecutionPolicy).toMatchObject({ status: "warning", passed: true });
    expect(result.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-047", status: "violation", severity: "warning" }));
  });

  it("lets severity overrides promote warnings to errors or demote errors to warnings", async () => {
    const promoted = await session({ settings: { ...settings, fileParallelism: false }, configRules: { "TEST-047": { severity: "error" } } }).run();
    expect(promoted).toMatchObject({ status: "failed", passed: false, exitCode: 1 });

    const demoted = await session({ settings: { ...settings, pool: "threads" }, configRules: { "TEST-048": { severity: "warning" } } }).run();
    expect(demoted).toMatchObject({ status: "passed", passed: true, exitCode: 0 });
    expect(demoted.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-048", status: "violation", severity: "warning" }));
  });

  it("reports missing required profiles as insufficient but does not require disabled fields", async () => {
    const missing = await session({ includeProfile: false }).run();
    expect(missing).toMatchObject({ status: "insufficient", passed: false, exitCode: 3 });

    const disabled = await session({ includeProfile: false, configRules: Object.fromEntries(["TEST-046", "TEST-047", "TEST-048", "TEST-049"]
      .map((ruleId) => [ruleId, { enabled: false }])) }).run();
    expect(disabled).toMatchObject({ status: "passed", passed: true, exitCode: 0 });
    expect(disabled.vitestExecutionPolicy).toMatchObject({ status: "not-applicable", findings: [] });
  });

  it("re-executes a trusted stored run when its profile is missing instead of reusing passing test evidence", async () => {
    const fixture = session();
    expect(await fixture.api.runGate(fixture.gateInput)).toMatchObject({ status: "passed", passed: true });
    expect(fixture.calls()).toBe(1);
    const stored = fixture.savedRuns[0];
    if (stored) fixture.savedRuns[0] = { ...stored, executionProfile: undefined, executionProfiles: undefined };

    const repaired = await fixture.api.runGate(fixture.gateInput);
    expect(repaired).toMatchObject({ status: "passed", passed: true });
    expect(fixture.calls()).toBe(2);
    expect(repaired.results).toContainEqual(expect.objectContaining({ reused: false, suiteId: suite.id, variantId: variant.id }));
  });

  it("inspects only profiles belonging to the selected run group", async () => {
    const fixture = session();
    await fixture.run();
    await fixture.run();
    const inspected = await fixture.api.inspect(fixture.input);
    expect(inspected).toMatchObject({
      status: "observed",
      executionProfiles: [{ identity: { runId: "run-2" } }],
      vitestExecutionPolicy: { status: "passed" },
    });
  });

  it("aggregates profile findings at the top level for a multi-variant run", async () => {
    const fixture = session({ variants: [variant, { ...variant, id: "windows" }] });
    const result = await fixture.run();
    expect(result).toMatchObject({ status: "passed", passed: true, exitCode: 0 });
    expect(result.results).toHaveLength(2);
    expect(result.vitestExecutionPolicy).toMatchObject({ status: "passed", passed: true });
    const policyResult = result.vitestExecutionPolicy as { findings: readonly unknown[] };
    expect(policyResult.findings).toHaveLength(8);
    expect(result.findings).toHaveLength(8);
  });
});
