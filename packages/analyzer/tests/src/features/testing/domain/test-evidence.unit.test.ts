import { describe, expect, it } from "vitest";

import { calculateTestWorkerBudget } from "#src/features/testing/domain/test-budget.js";
import { aggregateTestRuns, evaluateBehaviorRequirements, evaluateTestCoverage, evaluateTestExecution, evaluateTestingGate, mergeTestCoverageReports } from "#src/features/testing/domain/test-evidence.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

type TestSuite = TestSystem["suites"][number];
type TestVariant = NonNullable<Parameters<typeof evaluateTestExecution>[0]["variant"]>;
type TestSystem = NonNullable<Parameters<typeof evaluateTestingGate>[0]["system"]>;
type EvidenceCase = { id?: string; caseId?: string; file: string; attempt?: number; project?: string; status: string;
  attempts?: { status: string; attempt?: number }[] };
// These inputs deliberately include malformed runner reports.
type EvidenceOverrides = Record<string, unknown> & { cases?: EvidenceCase[]; attempts?: EvidenceCase[] };
type CoveragePolicy = NonNullable<Parameters<typeof evaluateTestCoverage>[0]["policy"]>;

const owner = testingOwner({ owner: "application:client", ownerKind: "application" });
const suite = testingSuite({ id: "client-unit", owner: owner.owner });
const variant: TestVariant = { id: "linux", required: true, project: null, platform: "any", shards: ["default"] };
const fingerprint = { sha256: "a".repeat(64) };
const evidence = (overrides: EvidenceOverrides = {}) => {
  const cases = overrides.cases ?? overrides.attempts ?? [{ id: "order-total", file: "tests/src/order-total.unit.test.js", status: "passed", attempts: [{ status: "passed" }] }];
  return { apiVersion: "monoatlas.test-run/v1" as const, suiteId: suite.id, variantId: variant.id,
  runId: "run-1", runner: { id: suite.runner, version: suite.runnerVersion }, status: "completed", startedAt: "2026-11-11T10:00:00Z", finishedAt: "2026-11-11T10:00:01Z",
  fingerprint, observedFingerprint: { value: fingerprint.sha256, inputs: [{ path: "tests/a.unit.test.js", sha256: "source" }] },
  inputsUnchanged: true, trust: { status: "local" as const }, shards: [{ id: "default", status: "completed" }],
  discovery: { level: "cases" as const, selectedFiles: [...new Set(cases.map(({ file }) => file))],
    cases: [...new Map(cases.map((testCase) => {
      const id = testCase.caseId ?? testCase.id;
      if (!id) throw new Error("Missing case identifier");
      return [id, { id, file: testCase.file, project: testCase.project }] as const;
    })).values()] },
    cases, errors: [], ...overrides };
};

describe("test execution evidence", () => {
  it("reports memory refusal before starting a runner without inventing a version mismatch", () => {
    const policy = { maxWorkers: 2, maxConcurrency: null, budget: { reserveMiB: 512, workerMiB: 1024, reserveCpu: 0 } };
    const host = { availableParallelism: 4, availableMemoryMiB: 1200, userLimit: null, ciLimit: null };
    const decision = calculateTestWorkerBudget(policy, host);
    expect(decision.status).toBe("over-budget");
    const failed = evidence({ status: "incomplete", runner: { id: suite.runner, version: null }, cases: [],
      errors: [{ code: "TEST_BUDGET_OVER_BUDGET", phase: "preflight", message: decision.warnings[0] }] });
    const result = evaluateTestExecution({ suite, variant, evidence: failed });
    expect(result.status).toBe("execution-error");
    expect(result.reasons[0]).toMatch(/preflight.*TEST_BUDGET_OVER_BUDGET.*1200 MiB.*1536 MiB/);
    expect(result.reasons).not.toContain("runner-version-mismatch");
    expect(result.reasons).not.toContain("no-active-cases");
    const wrong = { ...failed, runner: { id: suite.runner, version: "different" } };
    expect(evaluateTestExecution({ suite, variant, evidence: wrong }).reasons).toContain("runner-version-mismatch");
    expect(calculateTestWorkerBudget(policy, { ...host, availableMemoryMiB: 1536 }).maxWorkers).toBe(1);
    for (const version of ["different", null]) {
      const completed = evidence({ runner: { id: suite.runner, version } });
      expect(evaluateTestExecution({ suite, variant, evidence: completed }).reasons).toContain("runner-version-mismatch");
    }
  });

  it("accepts complete local evidence and rejects stale, empty, skipped, focused, and untrusted runs", () => {
    expect(evaluateTestExecution({ suite, variant, evidence: evidence(), expectedFingerprint: fingerprint }).passed).toBe(true);
    for (const change of [
      { fingerprint: { sha256: "b".repeat(64) } },
      { cases: [] },
      { cases: [{ id: "order-total", file: "tests/src/order-total.unit.test.js", status: "skipped" }] },
      { focused: true },
      { trust: { status: "untrusted" } },
      { trust: undefined },
    ]) expect(evaluateTestExecution({ suite, variant, evidence: evidence(change), expectedFingerprint: fingerprint }).passed).toBe(false);
  });

  it("keeps execution evidence insufficient when repository selection is unavailable", () => {
    const unavailableFingerprint = { sha256: "a".repeat(64), inputs: [
      { path: "repository:selection", sha256: "b".repeat(64), status: "unavailable" },
    ] };
    const disabledPolicyFingerprint = { sha256: "a".repeat(64), inputs: [
      { path: "repository:selection", sha256: "b".repeat(64), status: "disabled" },
    ] };
    const evaluation = evaluateTestExecution({ suite, variant, evidence: evidence({ fingerprint: unavailableFingerprint }),
      expectedFingerprint: disabledPolicyFingerprint });
    expect(evaluation.passed).toBe(false);
    expect(evaluation.reasons).toContain("repository-selection-unavailable");
  });

  it("keeps retry history and only accepts a flaky pass under a current exact quarantine", () => {
    const flaky = evidence({ cases: [{ id: "order-total", file: "tests/order.unit.test.js", status: "passed",
      attempts: [{ status: "failed" }, { status: "passed" }] }] });
    expect(evaluateTestExecution({ suite, variant, evidence: flaky, expectedFingerprint: fingerprint }).reasons).toContain("flaky-case:order-total");
    const quarantine = [{ suite: suite.id, variant: variant.id, caseId: "order-total", reason: "tracked intermittent worker", maintainer: "team", issue: "QA-9", expiresAt: "2026-11-12T00:00:00Z" }];
    expect(evaluateTestExecution({ suite, variant, evidence: flaky, expectedFingerprint: fingerprint, quarantine, now: "2026-11-11T00:00:00Z" }).passed).toBe(true);
    expect(evaluateTestExecution({ suite, variant, evidence: flaky, expectedFingerprint: fingerprint, quarantine, now: "2026-11-13T00:00:00Z" }).passed).toBe(false);
  });

  it("rejects duplicate, missing and reordered native attempt numbers even when flaky is allowed", () => {
    for (const sequence of [[2, 1], [1, 1], [1, 3]]) {
      const run = evidence({ cases: [{ id: "order-total", file: "tests/order.unit.test.js", status: "passed",
        attempts: [{ attempt: sequence[0], status: "failed" }, { attempt: sequence[1], status: "passed" }] }] });
      const evaluated = evaluateTestExecution({ suite, variant, evidence: run, allowFlaky: true });
      expect(evaluated.passed).toBe(false);
      expect(evaluated.reasons).toContain("invalid-attempt-sequence:order-total");
    }
  });

  it("rejects missing discovered results in direct evidence and authenticated gate runs", () => {
    const missing = { id: "omitted", file: "tests/src/omitted.unit.test.js" };
    const partial = evidence({ discovery: { level: "cases", selectedFiles: [missing.file], cases: [missing] } });
    expect(evaluateTestExecution({ suite, variant, evidence: partial }).reasons).toContain("missing-discovered-case-result:omitted");
    const run = { ...partial, cases: undefined, scope: { suiteId: suite.id, variantId: variant.id, shard: "default" },
      execution: { status: "completed", startedAt: partial.startedAt, finishedAt: partial.finishedAt },
      attempts: [{ caseId: "order-total", file: "tests/src/order-total.unit.test.js", attempt: 1, status: "passed" }] };
    const system: TestSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [],
      suites: [{ ...suite, variants: [variant] }], gates: [{ id: "ci", scopeOwners: [],
        requiredSuites: [{ suite: suite.id, variants: [variant.id] }], requiredCapabilities: [],
        policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }], requirements: [], quarantine: [], deviations: [] };
    const result = evaluateTestingGate({ system, gateId: "ci", runs: [run], expectedFingerprint: fingerprint });
    expect(result.passed).toBe(false);
    expect(result.status).toBe("execution-error");
    expect(result.suites[0].errors).toContainEqual(expect.objectContaining({ code: "TEST_CASE_RESULT_MISSING" }));
    expect(evaluateTestingGate({ system, gateId: "ci", runs: [{ ...run, attempts: [] }], expectedFingerprint: fingerprint }).status).toBe("execution-error");
  });

  it("requires every shard from one current run group and does not let an earlier pass hide a later failure", () => {
    const shardedVariant: TestVariant = { id: "linux", required: true, project: null, platform: "any", shards: ["1/2", "2/2"] };
    const shard = (id: string, group: string, status: "passed" | "failed", hash = fingerprint.sha256) => ({
      ...evidence({ runId: `${group}-${id}`, runGroupId: group, fingerprint: { value: hash },
        scope: { suiteId: suite.id, variantId: variant.id, shard: id },
        execution: { status: "completed", startedAt: "2026-11-11T10:00:00Z", finishedAt: group === "new" ? "2026-11-11T10:00:04Z" : "2026-11-11T10:00:01Z" },
        attempts: [{ caseId: `${id}-case`, file: "tests/a.unit.test.js", attempt: 1, status }], cases: undefined,
      }), cases: undefined, scope: { suiteId: suite.id, variantId: variant.id, shard: id } });
    const system: TestSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [],
      suites: [{ ...suite, variants: [shardedVariant] }], gates: [{ id: "ci", scopeOwners: [], requiredCapabilities: [],
        requiredSuites: [{ suite: suite.id, variants: ["linux"] }], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [], quarantine: [], deviations: [] };
    const runs = [shard("1/2", "old", "passed"), shard("2/2", "old", "passed"), shard("1/2", "new", "failed"), shard("2/2", "new", "passed")];
    const result = evaluateTestingGate({ system, gateId: "ci", runs, expectedFingerprints: { "client-unit:linux": fingerprint } });
    expect(result.passed).toBe(false);
    expect(result.suites[0].reasons).toContain("failed-case:1/2-case");
    expect(aggregateTestRuns(runs.slice(2), suite.id, variant.id)?.shards).toHaveLength(2);
  });

  it.each<[string, EvidenceOverrides, string, TestSuite?, TestVariant?]>([
    ["focused tests", { focused: true }, "failed"],
    ["zero active cases", { cases: [] }, "failed"],
    ["collection error with no collected cases", { cases: [], errors: [{ code: "TEST_COLLECTION_ERROR", phase: "collection", message: "module import failed" }] }, "execution-error"],
    ["ordinary runner exit with no collected cases", { cases: [], errors: [{ code: "TEST_RUNNER_EXIT", phase: "execution", message: "runner exited 1" }] }, "failed"],
    ["completed empty required suite", { cases: [], errors: [] }, "failed"],
    ["assertion failure with ordinary runner exit", { cases: [{ id: "a", file: "tests/a.js", status: "failed" }], errors: [{ code: "TEST_RUNNER_EXIT", phase: "execution", message: "runner exited 1" }] }, "failed"],
    ["skips", { cases: [{ id: "a", file: "tests/a.js", status: "skipped" }] }, "failed"],
    ["todo cases", { cases: [{ id: "a", file: "tests/a.js", status: "todo" }] }, "failed"],
    ["expected failures", { cases: [{ id: "a", file: "tests/a.js", status: "expected-failure" }] }, "failed"],
    ["passing case contradicts its failed final attempt", { cases: [{ id: "a", file: "tests/a.js", status: "passed", attempts: [{ status: "failed" }] }] }, "insufficient"],
    ["retry failure then pass beyond policy", { cases: [{ id: "a", file: "tests/a.js", status: "passed", attempts: [{ status: "failed" }, { status: "passed" }] }] }, "failed", { ...suite, retryPolicy: { retries: 0 } }],
    ["setup failure", { errors: [{ phase: "preflight", code: "setup", message: "failed" }] }, "execution-error"],
    ["teardown failure", { errors: [{ phase: "teardown", code: "cleanup", message: "failed" }] }, "execution-error"],
    ["timeout", { status: "timeout" }, "execution-error"],
    ["cancelled", { status: "cancelled" }, "execution-error"],
    ["incomplete final result", { status: "running" }, "execution-error"],
    ["dirty inputs", { inputsUnchanged: false }, "insufficient"],
    ["wrong runner", { runner: { id: "vitest", version: suite.runnerVersion } }, "execution-error"],
    ["wrong runner version", { runner: { id: suite.runner, version: "wrong" } }, "execution-error"],
    ["missing required project", { discovery: { cases: [{ id: "a" }] } }, "execution-error", suite, { ...variant, project: "web" }],
    ["wrong project", { discovery: { cases: [{ id: "a", project: "api" }] } }, "execution-error", suite, { ...variant, project: "web" }],
    ["missing required shard", { shards: [] }, "insufficient", suite, { ...variant, id: "linux", shards: ["1/2"] }],
    ["unexpected shard", { shards: [{ id: "rogue", status: "completed" }] }, "execution-error"],
    ["duplicate shard", { shards: [{ id: "default", status: "completed" }, { id: "default", status: "completed" }] }, "execution-error"],
    ["missing runner observed fingerprint", { observedFingerprint: null }, "insufficient"],
    ["missing discovery", { discovery: null }, "insufficient"],
    ["omitted expected file", { discovery: { level: "cases", expectedFiles: ["tests/omitted.unit.test.js"], selectedFiles: [], cases: [] } }, "insufficient"],
    ["case discovery without cases", { discovery: { level: "cases", selectedFiles: [] } }, "insufficient"],
    ["dynamic discovery without cases", { discovery: { level: "dynamic", selectedFiles: [] } }, "insufficient"],
    ["required capability absent", {}, "insufficient", { ...suite, requiredCapabilities: ["coverage"] }],
  ])("rejects %s evidence", (_label: string, overrides: EvidenceOverrides, status: string, suiteOverride: TestSuite = suite, variantOverride: TestVariant = variant) => {
    const result = evaluateTestExecution({ suite: suiteOverride, variant: variantOverride, evidence: evidence(overrides), expectedFingerprint: fingerprint });
    expect(result.status).toBe(status);
  });

  it("does not fill missing shard evidence from another run group or trust a self-declared capability", () => {
    const system: TestSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [owner],
      suites: [{ ...suite, variants: [{ ...variant, id: "linux", shards: ["1/2", "2/2"] }] }],
      gates: [{ id: "ci", scopeOwners: ["application:client"], requiredCapabilities: ["coverage"], requiredSuites: [{ suite: suite.id, variants: ["linux"] }],
        policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }], requirements: [], quarantine: [], deviations: [] };
    const makeShard = (id: string, group: string, overrides: EvidenceOverrides = {}) => ({ ...evidence({ runId: `${group}-${id}`, runGroupId: group, scope: { suiteId: suite.id, variantId: "linux", shard: id },
      shards: undefined, capabilities: [{ id: "coverage", status: "observed" }],
      attempts: [{ caseId: `${id}-case`, file: "tests/a.unit.test.js", attempt: 1, status: "passed" }], ...overrides }),
      scope: { suiteId: suite.id, variantId: "linux", shard: id }, execution: { status: "completed", startedAt: "2026-11-11T10:00:00Z", finishedAt: group === "new" ? "2026-11-11T10:00:02Z" : "2026-11-11T10:00:01Z" } });
    const mixed = evaluateTestingGate({ system, gateId: "ci", runs: [makeShard("1/2", "old"), makeShard("2/2", "new")], expectedFingerprints: { "client-unit:linux": fingerprint } });
    expect(mixed.passed).toBe(false);
    expect(mixed.suites[0].reasons).toContain("missing-shard:1/2");
    const noGroup = evaluateTestingGate({ system, gateId: "ci", runs: [makeShard("1/2", "old", { runGroupId: undefined }), makeShard("2/2", "new", { runGroupId: undefined })], expectedFingerprints: { "client-unit:linux": fingerprint } });
    expect(noGroup.passed).toBe(false);
    const independentSnapshots = [makeShard("1/2", "same", { capabilities: [{ id: "coverage", status: "observed" }], observedFingerprint: { value: "1".repeat(64), inputs: [{ path: "tests/a.js", sha256: "a" }] } }),
      makeShard("2/2", "same", { capabilities: [{ id: "coverage", status: "observed" }], observedFingerprint: { value: "2".repeat(64), inputs: [{ path: "tests/b.js", sha256: "b" }] } })];
    const combined = evaluateTestingGate({ system, gateId: "ci", runs: independentSnapshots, expectedFingerprints: { "client-unit:linux": fingerprint } });
    expect(combined.suites[0].reasons).toEqual([]);
    expect(combined.passed).toBe(true);
  });

  it("requires full scope, managed owners, and fresh trusted capability observations", () => {
    const system: TestSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [owner],
      suites: [{ ...suite, variants: [variant] }], gates: [{ id: "ci", scopeOwners: [owner.owner], requiredCapabilities: ["discovery"],
        requiredSuites: [{ suite: suite.id, variants: [variant.id] }], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [], quarantine: [], deviations: [] };
    const full = evidence({ capabilities: [{ id: "discovery", status: "observed" }],
      execution: { status: "completed", startedAt: "2026-11-11T10:00:00Z", finishedAt: "2026-11-11T10:00:01Z" },
      scope: { suiteId: suite.id, variantId: variant.id, shard: "default" },
      attempts: [{ caseId: "order-total", file: "tests/src/order-total.unit.test.js", attempt: 1, status: "passed" }] });
    expect(evaluateTestingGate({ system, gateId: "ci", runs: [full], expectedFingerprint: fingerprint }).passed).toBe(true);
    expect(evaluateTestingGate({ system, gateId: "ci", runs: [full], expectedFingerprint: fingerprint, selectedScope: "affected" }).status).toBe("partial");
    const unmanaged: TestSystem = { ...system, owners: [{ ...owner, management: "unmanaged" }] };
    expect(evaluateTestingGate({ system: unmanaged, gateId: "ci", runs: [full], expectedFingerprint: fingerprint }).passed).toBe(false);
    const noExecutable: TestSystem = { ...system, owners: [{ ...owner, management: "no-executable" }] };
    const result = evaluateTestingGate({ system: noExecutable, gateId: "ci", runs: [full], expectedFingerprint: fingerprint });
    expect(result.passed).toBe(false);
    expect(result.scopeOwners?.[0].status).toBe("not-applicable");
    const staleCapability = evidence({ capabilities: [{ id: "discovery", status: "observed" }], fingerprint: { sha256: "b".repeat(64) } });
    expect(evaluateTestingGate({ system, gateId: "ci", runs: [staleCapability], expectedFingerprint: fingerprint }).unavailableCapabilities).toContain("discovery");
  });

  it("requires each gate capability from every required suite, variant, and shard", () => {
    const shardedVariant: TestVariant = { id: "linux", required: true, project: null, platform: "any", shards: ["1/2", "2/2"] };
    const javascriptSuite: TestSuite = { ...suite, id: "javascript-tests", variants: [shardedVariant] };
    const foreignSuite: TestSuite = { ...suite, id: "foreign-tests", runner: "external", runnerVersion: "monoatlas.test-bridge/v1",
      bridgeVersion: "monoatlas.test-bridge/v1", variants: [shardedVariant] };
    const system: TestSystem = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1", owners: [owner],
      suites: [javascriptSuite, foreignSuite], gates: [{ id: "ci", scopeOwners: [owner.owner],
      requiredCapabilities: ["imports"], requiredSuites: [
        { suite: javascriptSuite.id, variants: ["linux"] }, { suite: foreignSuite.id, variants: ["linux"] },
      ], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }], requirements: [], quarantine: [], deviations: [] };
    const expectedFingerprints = { "javascript-tests:linux": fingerprint, "foreign-tests:linux": fingerprint };
    const makeRun = (selectedSuite: TestSuite, shard: string, capabilityStatus: string) => evidence({
      suiteId: selectedSuite.id, variantId: "linux", runId: `${selectedSuite.id}-${shard}`, runGroupId: selectedSuite.id,
      runner: { id: selectedSuite.runner, version: selectedSuite.runnerVersion },
      scope: { suiteId: selectedSuite.id, variantId: "linux", shard },
      shards: undefined, cases: undefined,
      attempts: [{ caseId: `${selectedSuite.id}-${shard}`, file: `tests/${selectedSuite.id}.unit.test.js`, attempt: 1, status: "passed" }],
      capabilities: [{ id: "imports", status: capabilityStatus }],
      execution: { status: "completed", startedAt: "2026-11-11T10:00:00Z", finishedAt: "2026-11-11T10:00:01Z" },
    });
    const javascriptRuns = [makeRun(javascriptSuite, "1/2", "observed"), makeRun(javascriptSuite, "2/2", "observed")];
    const foreignUnavailableRuns = [makeRun(foreignSuite, "1/2", "unavailable"), makeRun(foreignSuite, "2/2", "unavailable")];

    const runs = [...javascriptRuns, ...foreignUnavailableRuns];
    const requiredSuites = system.gates[0].requiredSuites;
    for (const selectionOrder of [requiredSuites, [...requiredSuites].reverse()]) {
      const selectedSystem = { ...system, gates: [{ ...system.gates[0], requiredSuites: selectionOrder }] };
      for (const runOrder of [runs, [...runs].reverse()]) {
        const result = evaluateTestingGate({ system: selectedSystem, gateId: "ci", runs: runOrder, expectedFingerprints });
        expect(result.passed).toBe(false);
        expect(result.unavailableCapabilities).toEqual(["imports"]);
      }
    }

    const oneUnavailableShard = [makeRun(javascriptSuite, "1/2", "unavailable"), makeRun(javascriptSuite, "2/2", "observed"),
      ...foreignUnavailableRuns.map((run) => ({ ...run, capabilities: [{ id: "imports", status: "observed" }] }))];
    const shardResult = evaluateTestingGate({ system, gateId: "ci", runs: oneUnavailableShard, expectedFingerprints });
    expect(shardResult.passed).toBe(false);
    expect(shardResult.unavailableCapabilities).toEqual(["imports"]);

    const allObserved = [...javascriptRuns, ...foreignUnavailableRuns.map((run) => ({ ...run, capabilities: [{ id: "imports", status: "observed" }] }))];
    expect(evaluateTestingGate({ system, gateId: "ci", runs: allObserved, expectedFingerprints }).passed).toBe(true);
    expect(evaluateTestingGate({ system, gateId: "ci", runs: allObserved, expectedFingerprints, selectedScope: "affected" }).status).toBe("partial");
  });
});

describe("coverage and behavior requirement evidence", () => {
  it("keeps unimported production files in the denominator and reports missing metrics", () => {
    const result = evaluateTestCoverage({ policy: { mode: "enforce", metrics: ["lines"], thresholds: { lines: 90 }, exclude: [] },
      sources: [{ path: "src/used.js", role: "production" }, { path: "src/never-imported.js", role: "production" }],
      report: { fingerprint, files: [{ path: "src/used.js", sourceHash: "same", lines: { covered: 8, total: 10 } }] }, expectedFingerprint: fingerprint });
    expect(result.passed).toBe(false);
    expect(result.missing).toContain("src/never-imported.js");
    expect(result.metrics?.lines).toBe(80);
    expect(result.findings).toEqual([
      expect.objectContaining({ ruleId: "TEST-032", status: "violation", passed: false }),
      expect.objectContaining({ ruleId: "TEST-033", status: "unavailable", passed: null }),
    ]);
  });

  it("compares coverage thresholds only when the full denominator and metric are known", () => {
    const policy: CoveragePolicy = { mode: "enforce", metrics: ["lines"], thresholds: { lines: 90 }, exclude: [] };
    const sources = [{ path: "src/order.js", role: "production" }];
    const report = (lines: { covered: number; total: number } | null) => ({ fingerprint, files: [{ path: "src/order.js", ...(lines ? { lines } : {}) }] });
    const below = evaluateTestCoverage({ policy, sources, report: report({ covered: 8, total: 10 }), expectedFingerprint: fingerprint });
    expect(below.findings).toEqual([
      expect.objectContaining({ ruleId: "TEST-032", status: "observed", passed: true }),
      expect.objectContaining({ ruleId: "TEST-033", status: "violation", passed: false }),
    ]);
    const met = evaluateTestCoverage({ policy, sources, report: report({ covered: 9, total: 10 }), expectedFingerprint: fingerprint });
    expect(met.passed).toBe(true);
    expect(met.findings?.find(({ ruleId }) => ruleId === "TEST-033")).toMatchObject({ status: "observed", passed: true });
    const absent = evaluateTestCoverage({ policy, sources, report: report(null), expectedFingerprint: fingerprint });
    expect(absent.passed).toBe(false);
    expect(absent.findings).toEqual([
      expect.objectContaining({ ruleId: "TEST-032", status: "violation", passed: false }),
      expect.objectContaining({ ruleId: "TEST-033", status: "unavailable", passed: null }),
    ]);
  });

  it("matches coverage include/exclude globs and treats empty branch opportunity as unavailable rather than zero", () => {
    const sources = [
      { path: "src/a.js", role: "production" },
      { path: "src/generated/schema.js", role: "production" },
      { path: "src/types.d.ts", role: "production" },
      { path: "other/not-included.js", role: "production" },
    ];
    const result = evaluateTestCoverage({ policy: { mode: "report", metrics: ["lines", "branches"], thresholds: {},
      include: ["src/**/*.js"], exclude: [{ path: "src/generated/**", reason: "generated source has no executable behavior" }] },
      sources, report: { fingerprint, files: [{ path: "src/a.js", lines: { covered: 4, total: 4 }, branches: { covered: 0, total: 0 } }] }, expectedFingerprint: fingerprint });
    expect(result.passed).toBe(true);
    expect(result.metrics).toEqual({ lines: 100, branches: null });
    expect(result.missing).toEqual([]);
    expect(result.exclusions).toEqual([{ path: "src/generated/**", reason: "generated source has no executable behavior", matched: ["src/generated/schema.js"] }]);
    expect(result.limitations).toContain("metric:branches:no-opportunities");

    const enforced = evaluateTestCoverage({ policy: { mode: "enforce", metrics: ["branches"], thresholds: { branches: 80 },
      include: ["src/**/*.js"], exclude: [] }, sources: [sources[0]],
      report: { fingerprint, files: [{ path: "src/a.js", branches: { covered: 0, total: 0 } }] }, expectedFingerprint: fingerprint });
    expect(enforced.passed).toBe(false);
    expect(enforced.missing).toContain("threshold:branches:no-opportunities");
    expect(enforced.findings?.find(({ ruleId }) => ruleId === "TEST-033")).toMatchObject({ status: "unavailable", passed: null });
  });

  it("merges only compatible per-location shard hit maps", () => {
    const report = (hits: number) => ({ fingerprint, format: "istanbul", tool: { id: "vitest", version: "5.1.2" }, files: [{ path: "src/a.js", sourceHash: "source", sourceMapVersion: "1",
      hits: { lines: { one: hits, two: 0 }, branches: {}, functions: {}, statements: {} } }] });
    const merged = mergeTestCoverageReports([report(0), report(1)]);
    expect(merged.files[0].lines).toEqual({ covered: 1, total: 2 });
    const withoutSourceMap = (hits: number) => ({ ...report(hits), files: [{ ...report(hits).files[0], sourceMapVersion: null }] });
    expect(mergeTestCoverageReports([withoutSourceMap(0), withoutSourceMap(1)]).files[0].lines).toEqual({ covered: 1, total: 2 });
    expect(mergeTestCoverageReports([report(0), { ...report(1), files: [{ ...report(1).files[0], sourceHash: "different" }] }]).status).toBe("unavailable");
    expect(mergeTestCoverageReports([report(0), withoutSourceMap(1)]).status).toBe("unavailable");
    expect(mergeTestCoverageReports([report(0), { ...report(1), files: [report(1).files[0], report(1).files[0]] }])
      .reason).toBe("duplicate-source-identity");
    expect(mergeTestCoverageReports([{ ...report(0), files: [report(0).files[0], report(0).files[0]] }])
      .reason).toBe("duplicate-source-identity");
  });

  it("does not report an empty behavior register as full coverage and requires fresh active links", () => {
    expect(evaluateBehaviorRequirements({ requirements: [], tests: [], runs: [] }).status).toBe("not-declared");
    const requirements = [{ id: "order-survives-refresh", owner: "application:client" as const, critical: true, variants: ["linux"],
      review: { required: true, reviewer: "owner", reviewedAt: "2026-11-11T10:00:00Z", scope: "checkout" } }];
    const tests = [{ id: "checkout.e2e.test.js", path: "tests/e2e/checkout.e2e.test.js", covers: [requirements[0].id] }];
    expect(evaluateBehaviorRequirements({ requirements, tests, runs: [{ file: tests[0].path, status: "skipped", fresh: true, variantId: "linux" }] }).passed).toBe(false);
    expect(evaluateBehaviorRequirements({ requirements, tests, runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "other" }] }).passed).toBe(false);
    expect(evaluateBehaviorRequirements({ requirements, tests, runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "linux", flaky: true }] }).passed).toBe(false);
    expect(evaluateBehaviorRequirements({ requirements, tests, runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "linux" }] }).passed).toBe(true);
    const noReview = evaluateBehaviorRequirements({ requirements: [{ ...requirements[0], review: { required: true, reviewer: null, reviewedAt: null, scope: null } }],
      tests, runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "linux" }] });
    expect(noReview.passed).toBe(false);
    expect(noReview.review?.status).toBe("insufficient");
    const expiredQuarantineLink = evaluateBehaviorRequirements({ requirements, tests,
      runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "linux", quarantined: true }] });
    expect(expiredQuarantineLink.passed).toBe(false);
  });

  it("rejects missing metrics, source-map incompatibility, expired quarantine, and wrong critical variants", () => {
    const metrics = evaluateTestCoverage({ policy: { mode: "enforce", metrics: ["branches"], thresholds: { branches: 40 }, exclude: [] },
      sources: [{ path: "src/a.js", role: "production" }], report: { fingerprint, files: [{ path: "src/a.js", branches: { covered: 1, total: 2 } }] }, expectedFingerprint: fingerprint });
    expect(metrics.passed).toBe(true);
    const absent = evaluateTestCoverage({ policy: { mode: "enforce", metrics: ["lines", "branches"], thresholds: { lines: 80, branches: 80 }, exclude: [] },
      sources: [{ path: "src/a.js", role: "production" }], report: { fingerprint, files: [{ path: "src/a.js", lines: { covered: 1, total: 2 } }] }, expectedFingerprint: fingerprint });
    expect(absent.missing).toContain("src/a.js:branches");
    const report = (sourceMapVersion: string) => ({ fingerprint, format: "istanbul", tool: { id: "vitest", version: "5.1.2" }, files: [{ path: "src/a.js", sourceHash: "source", sourceMapVersion,
      hits: { lines: { one: 1 }, branches: {}, functions: {}, statements: {} } }] });
    expect(mergeTestCoverageReports([report("1"), report("2")])).toMatchObject({ status: "unavailable", reason: "location-hit-data-required-for-shard-merge" });

    const requirement = { id: "critical-flow", owner: "application:client" as const, critical: true, variants: ["linux"], review: { required: true, reviewer: "team", reviewedAt: "2026-11-11T00:00:00Z", scope: "checkout" } };
    const tests = [{ id: "checkout", path: "tests/checkout.test.js", covers: [requirement.id] }];
    const expiredQuarantine = evaluateTestExecution({ suite, variant, evidence: evidence({ cases: [{ id: "order-total", file: "tests/checkout.test.js", status: "passed", attempts: [{ status: "failed" }, { status: "passed" }] }] }),
      expectedFingerprint: fingerprint, quarantine: [{ suite: suite.id, variant: variant.id, caseId: "order-total", reason: "old", maintainer: "team", issue: "QA-1", expiresAt: "2026-11-10T00:00:00Z" }], now: "2026-11-11T00:00:00Z" });
    expect(expiredQuarantine.passed).toBe(false);
    const wrongVariant = evaluateBehaviorRequirements({ requirements: [requirement], tests, runs: [{ file: tests[0].path, status: "passed", fresh: true, variantId: "macos", quarantined: true }] });
    expect(wrongVariant.passed).toBe(false);
    expect(wrongVariant.requirements[0].missingVariants).toContain("linux");
  });
});
