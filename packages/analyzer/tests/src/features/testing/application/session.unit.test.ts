/**
 * @scenario-id testing-gate-session
 * @targets package:analyzer#responsibility:src/features/testing/application
 * @scenario Gate sessions bind shared static facts and each runner result to current required inputs.
 * @flow Prepare the gate once → reuse or execute scoped variants and shards → verify trusted complete evidence.
 * @expect Mutation, cancellation, missing results and invalid evidence never produce a passing gate.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import { testingOwner, testingSuite } from "#tests/support/testing-system.js";

type Variant = { id: string; required: boolean; shards: string[] };
type CheckpointRequest = { suite: { id: string }; variant: { id: string } };
type Ports = Parameters<typeof createTestingUseCases>[0];
type SavedRun = Parameters<NonNullable<Ports["evidenceStore"]>["save"]>[1];
type Receipt = SavedRun & {
  runGroupId: string;
  scope: { shard: string };
  attempts: { file: string; status: string; attempt: number }[];
  capabilities: { id: string; status: string }[];
  fingerprint: { value: string };
  trust: { status: string };
  inputsUnchanged: boolean;
};
function assertSessionReceipt(run: SavedRun): asserts run is Receipt {
  assert.ok(typeof run.runGroupId === "string" && run.scope?.shard && run.fingerprint?.value);
  assert.ok(run.attempts?.every((attempt) => attempt.file && attempt.attempt));
  assert.ok(run.capabilities && run.trust?.status);
  assert.equal(typeof run.inputsUnchanged, "boolean");
}
type SessionState = {
  revision: number; staticAnalyses: number; inventoryCalls: number; checkpointCalls: number;
  runGroups: number; suiteRevisions: Record<string, number>; staticUnavailable?: boolean;
  runnerCalls: { suiteId: string; variantId: string; shard: string; inventory: unknown }[];
  receipts: Receipt[];
  checkpointSelections: { all: readonly CheckpointRequest[]; selected: readonly CheckpointRequest[] }[];
  onStatic?: () => void | Promise<void>;
  onCheckpoint?: (call: number) => void | Promise<void>;
  onRun?: (run: { scope: { variantId: string } }, args: { variant: { id: string } }) => void | Promise<void>;
  onSave?: (receipt: Receipt) => void | Promise<void>;
};

function fixture({ fallback = false, optimized = true, overlap = false } = {}) {
  const root = "/repository";
  const capabilities: TestingSystemModel["suites"][number]["requiredCapabilities"] = ["inventory", "imports", "quality", "discovery", "results"];
  const makeSuite = (id: string, variants: Variant[]) => testingSuite({
    id, runnerVersion: "24", requiredCapabilities: capabilities,
    files: { include: [`tests/${id}/*.test.js`, ...(overlap && id === "beta" ? ["tests/alpha/**/*.test.js"] : [])], exclude: [] },
    variants: variants.map((variant) => ({ project: null, platform: "any", ...variant })),
  });
  const system: TestingSystemModel = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
    owners: [testingOwner()], deviations: [],
    suites: [makeSuite("alpha", [{ id: "linux", required: true, shards: ["1/2", "2/2"] }, { id: "windows", required: true, shards: [] }]),
      makeSuite("beta", [{ id: "default", required: true, shards: [] }])],
    gates: [{ id: "full", scopeOwners: ["repository"], requiredSuites: [{ suite: "alpha", variants: ["linux", "windows"] },
      { suite: "beta", variants: ["default"] }], requiredCapabilities: capabilities,
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }], requirements: [], quarantine: [] };
  const files = ["tests/alpha/a.test.js", "tests/alpha/b.test.js", "tests/beta/c.test.js"]
    .map((filename) => ({ path: filename, owner: "repository", role: "test", executable: true }));
  const state: SessionState = { revision: 0, staticAnalyses: 0, inventoryCalls: 0, runnerCalls: [], receipts: [], checkpointCalls: 0, runGroups: 0, suiteRevisions: {}, checkpointSelections: [] };
  const fingerprint = (suite: { id: string }, variant: { id: string }) => ({ algorithm: "sha256" as const,
    value: createHash("sha256").update(`${state.revision}:${state.suiteRevisions[suite.id] ?? 0}:${suite.id}:${variant.id}`).digest("hex"), inputs: [] });
  const evaluate = async () => {
    state.staticAnalyses += 1;
    await state.onStatic?.();
    return { status: "observed", findings: [], capabilitiesBySuite: Object.fromEntries(system.suites.map((suite) => [suite.id,
      Object.fromEntries(capabilities.slice(0, 3).map((id) => [id, { status: state.staticUnavailable ? "unavailable" : "observed" }]))])) };
  };
  const repository: Ports["repository"] = {
    inventory: () => { state.inventoryCalls += 1; return files; },
    fingerprint: (_root, _system, suite, variant) => fingerprint(suite, variant),
    evaluate,
    ...(!fallback ? { prepare: async () => ({ files, staticResult: await evaluate() }),
      fingerprints: async (_root, _system, requests) => {
        state.checkpointCalls += 1;
        await state.onCheckpoint?.(state.checkpointCalls);
        return requests.map(({ suite, variant }) => fingerprint(suite, variant));
      } } : {}),
  };
  if (!fallback && optimized) repository.checkpoint = async (_root, _system, requests, selectedRequests) => {
    state.checkpointCalls += 1;
    state.checkpointSelections.push({ all: requests, selected: selectedRequests });
    await state.onCheckpoint?.(state.checkpointCalls);
    const generation = createHash("sha256").update(JSON.stringify(requests.map(({ suite, variant }) => fingerprint(suite, variant).value))).digest("hex");
    return { generation, generationFingerprint: { value: generation },
      fingerprints: selectedRequests.map(({ suite, variant }) => fingerprint(suite, variant)) };
  };
  const api = createTestingUseCases({ resolveSystem: () => ({ testingSystem: system }), repository,
    createRunGroupId: () => `group-${++state.runGroups}`,
    runner: { discoverTestSuite: () => { throw new Error("Unexpected discovery"); }, runTestSuite: async (args) => {
      const { suite, variant, expectedFingerprint } = args;
      state.runnerCalls.push({ suiteId: suite.id, variantId: variant.id, shard: variant.shard, inventory: args.inventory });
      const suiteFiles = files.filter((file) => file.path.startsWith(`tests/${suite.id}/`));
      const selectedFiles = (variant.shards.length ? [suiteFiles[variant.shard === "1/2" ? 0 : 1]] : suiteFiles).map((file) => file.path);
      const cases = selectedFiles.map((file) => ({ id: `${suite.id}:${variant.id}:${file}`, file: path.join(root, file) }));
      const run = { apiVersion: "monoatlas.test-run/v1", runId: `run-${state.runnerCalls.length}`,
        runner: { id: suite.runner, version: suite.runnerVersion }, scope: { suiteId: suite.id, variantId: variant.id, shard: variant.shard },
        fingerprint: expectedFingerprint, observedFingerprint: expectedFingerprint, inputsUnchanged: true,
        discovery: { level: "cases", expectedFiles: selectedFiles.map((file) => path.join(root, file)),
          selectedFiles: selectedFiles.map((file) => path.join(root, file)), cases },
        attempts: cases.map((entry) => ({ caseId: entry.id, file: entry.file, attempt: 1, status: "passed" })),
        capabilities: capabilities.map((id) => ({ id, status: ["inventory", "imports", "quality"].includes(id) ? "unavailable" : "observed" })),
        execution: { status: "completed", result: "passed", startedAt: "2026-11-12T00:00:00Z",
          finishedAt: new Date(Date.UTC(2026, 10, 12, 0, 0, state.runnerCalls.length)).toISOString() }, errors: [] };
      await state.onRun?.(run, args);
      return run;
    } },
    evidenceStore: { save: async (_root, receipt) => { assertSessionReceipt(receipt); state.receipts.push(receipt); await state.onSave?.(receipt); },
      read: () => state.receipts },
  });
  return { api, state, system, root, files, input: { root, gateId: "full" } };
}

describe("testing sessions", () => {
  it("distinguishes missing receipts from confirmed omissions in discovery", async () => {
    const { api, input } = fixture();
    const result = await api.verify(input);
    expect(result).toMatchObject({ passed: false, exitCode: 3 });
    expect(result.findings).not.toContainEqual(expect.objectContaining({ ruleId: "TEST-028", status: "violation" }));
  });

  it("lists every matching declaration with its own inclusion pattern", async () => {
    const { api, input } = fixture({ overlap: true });
    const result = await api.inspect({ ...input, filename: "tests/alpha/a.test.js" });
    expect(result).toMatchObject({ matchCount: 2, suitePlans: [
      { suiteId: "alpha", matchedPatterns: ["tests/alpha/*.test.js"] },
      { suiteId: "beta", matchedPatterns: ["tests/alpha/**/*.test.js"] },
    ] });
  });

  it("explains the variants and gate for a repository file without executing it", async () => {
    const { api, input, state } = fixture();
    const result = await api.inspect({ ...input, filename: "./tests/alpha/a.test.js" });
    expect(result).toMatchObject({ matchCount: 1, selectedPath: "tests/alpha/a.test.js",
      suitePlans: [{ suiteId: "alpha", matchedPatterns: ["tests/alpha/*.test.js"], gates: ["full"], budgetPreview: null,
        repairCommands: ["matlas tests run --suite alpha --variant linux", "matlas tests run --suite alpha --variant windows",
          "matlas tests run --gate full", "matlas tests verify --gate full"] }] });
    expect(state.runnerCalls).toHaveLength(0);
    await expect(api.inspect({ ...input, filename: "../outside" })).rejects.toThrow("inside the repository");
  });

  it.each([{ fallback: false, optimized: true }, { fallback: false, optimized: false }, { fallback: true, optimized: false }])(
    "prepares a stable gate once across suites, variants and disjoint shards (fallback=$fallback, optimized=$optimized)", async (options) => {
    const { api, state, files, input } = fixture(options);
    const result = await api.runGate(input);
    expect(result).toMatchObject({ passed: true, status: "passed", exitCode: 0 });
    expect(state.staticAnalyses).toBe(1);
    assert.ok("results" in result && result.results);
    expect(result.results).toHaveLength(3);
    expect(state.runnerCalls.map(({ suiteId, variantId, shard }) => `${suiteId}:${variantId}:${shard}`))
      .toEqual(["alpha:linux:1/2", "alpha:linux:2/2", "alpha:windows:default", "beta:default:default"]);
    expect(state.runnerCalls.every((call) => call.inventory === files)).toBe(true);
    expect(new Set(state.receipts.map((run) => run.runGroupId)).size).toBe(3);
    expect(state.receipts[0].runGroupId).toBe(state.receipts[1].runGroupId);
    expect(state.receipts.flatMap((run) => run.attempts).every((attempt) => !attempt.file.startsWith("/"))).toBe(true);
    expect(state.receipts.every((run) => run.capabilities.every((capability) => capability.status === "observed"))).toBe(true);
    expect(new Set(state.receipts.map((run) => run.fingerprint.value)).size).toBe(3);
    expect(state.checkpointSelections.every((checkpoint) => checkpoint.all.length === 3)).toBe(true);
    expect(state.checkpointSelections.some((checkpoint) => checkpoint.selected.length === 0)).toBe(options.optimized);
    expect(state.checkpointSelections.some((checkpoint) => checkpoint.selected.length === 1)).toBe(options.optimized);
  });

  it("reuses complete current trusted variant groups and force executes each variant again", async () => {
    const { api, state, input } = fixture();
    expect((await api.runGate(input)).passed).toBe(true);
    const originalCalls = state.runnerCalls.length;
    const reused = await api.runGate(input);
    expect(reused.passed).toBe(true);
    assert.ok("results" in reused && reused.results);
    expect(reused.results.every((result) => result.reused)).toBe(true);
    expect(state.runnerCalls).toHaveLength(originalCalls);
    const forced = await api.runGate({ ...input, force: true });
    expect(forced.passed).toBe(true);
    assert.ok("results" in forced && forced.results);
    expect(forced.results.every((result) => result.reused === false)).toBe(true);
    expect(state.runnerCalls).toHaveLength(originalCalls * 2);
    expect(state.staticAnalyses).toBe(3);
  });

  it("rejects a static result observed across different input generations before running a suite", async () => {
    const { api, state, input } = fixture();
    state.onStatic = () => { state.revision += 1; };
    expect(await api.runGate(input)).toMatchObject({ passed: false, status: "stale", exitCode: 3 });
    expect(state.runnerCalls).toHaveLength(0);
    expect(state.receipts).toHaveLength(0);
  });

  it("marks the current shard stale and stops subsequent runners when execution mutates inputs", async () => {
    const { api, state, input } = fixture();
    state.onRun = () => { state.revision += 1; };
    expect(await api.runGate(input)).toMatchObject({ passed: false, status: "stale", exitCode: 3 });
    expect(state.runnerCalls).toHaveLength(1);
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0].inputsUnchanged).toBe(false);
    expect(state.receipts[0].capabilities.find((capability) => capability.id === "quality")?.status).toBe("unavailable");
  });

  it("invalidates a selected runner when an unselected suite dependency changes in the optimized checkpoint", async () => {
    const { api, state, input } = fixture();
    state.onRun = () => { state.suiteRevisions.beta = 1; };
    const result = await api.runGate(input);
    expect(result).toMatchObject({ passed: false, status: "stale", exitCode: 3 });
    expect(state.runnerCalls).toHaveLength(1);
    expect(state.runnerCalls[0].suiteId).toBe("alpha");
    expect(state.receipts[0].inputsUnchanged).toBe(false);
    expect(state.checkpointSelections.at(-1)?.selected[0].suite.id).toBe("alpha");
  });

  it("revalidates all selected inputs between variants before starting the next runner", async () => {
    const { api, state, input } = fixture();
    state.onSave = (receipt) => { if (receipt.scope.shard === "2/2") state.revision += 1; };
    const result = await api.runGate(input);
    expect(result).toMatchObject({ passed: false, status: "stale", exitCode: 3 });
    expect(state.runnerCalls).toHaveLength(2);
    expect(state.runnerCalls.every((call) => call.variantId === "linux")).toBe(true);
  });

  it.each(["missing-shard", "skipped", "flaky", "untrusted"])("does not accept %s evidence and repairs it by executing the affected variant", async (defect) => {
    const { api, state, input } = fixture();
    expect((await api.runGate(input)).passed).toBe(true);
    if (defect === "missing-shard") state.receipts.splice(1, 1);
    else if (defect === "skipped") state.receipts[0].attempts[0].status = "skipped";
    else if (defect === "flaky") {
      const attempt = state.receipts[0].attempts[0];
      state.receipts[0].attempts = [{ ...attempt, status: "failed" }, { ...attempt, attempt: 2 }];
    } else state.receipts[0].trust.status = "untrusted";
    const rejected = await api.verify(input);
    expect(rejected.passed).toBe(false);
    expect(rejected.exitCode).not.toBe(0);
    const repaired = await api.runGate(input);
    expect(repaired.passed).toBe(true);
    assert.ok("results" in repaired && repaired.results);
    expect(repaired.results.find((entry) => "suiteId" in entry && entry.suiteId === "alpha" && "variantId" in entry && entry.variantId === "linux")?.reused).toBe(false);
    expect(repaired.results.filter((entry) => entry.reused)).toHaveLength(2);
  });

  it("rejects forged trust on explicitly supplied evidence", async () => {
    const { api, state, input } = fixture();
    await api.runGate(input);
    const result = await api.verify({ ...input, evidence: state.receipts.map((receipt) => ({ ...receipt, trust: { status: "local" } })) });
    expect(result.passed).toBe(false);
    assert.ok("suites" in result && result.suites);
    expect(result.suites.every((suite) => suite.reasons.includes("untrusted-origin"))).toBe(true);
  });

  it("does not start another runner when cancelled during a fingerprint checkpoint", async () => {
    const { api, state, input } = fixture();
    const controller = new AbortController();
    state.onCheckpoint = (call) => { if (call === 3) controller.abort(); };
    await expect(api.runGate({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: "ABORT_ERR" });
    expect(state.runnerCalls).toHaveLength(0);
    expect(state.receipts).toHaveLength(0);
  });

  it("honors cancellation at runner progress before invoking its adapter", async () => {
    const { api, state, input } = fixture();
    const controller = new AbortController();
    await expect(api.runGate({ ...input, signal: controller.signal,
      onProgress: (event: { phase: string }) => { if (event.phase === "runner") controller.abort(); } })).rejects.toMatchObject({ code: "ABORT_ERR" });
    expect(state.runnerCalls).toHaveLength(0);
  });

  it("does not return a passing reused gate after cancellation at final verification", async () => {
    const { api, state, input } = fixture();
    await api.runGate(input);
    const originalRunnerCalls = state.runnerCalls.length;
    const controller = new AbortController();
    await expect(api.runGate({ ...input, signal: controller.signal,
      onProgress: (event: { phase: string }) => { if (event.phase === "verify") controller.abort(); } })).rejects.toMatchObject({ code: "ABORT_ERR" });
    expect(state.runnerCalls).toHaveLength(originalRunnerCalls);
  });

  it("stops after an adapter observes cancellation without launching another shard", async () => {
    const { api, state, input } = fixture();
    const controller = new AbortController();
    state.onRun = () => controller.abort();
    await expect(api.runGate({ ...input, signal: controller.signal })).rejects.toMatchObject({ code: "ABORT_ERR" });
    expect(state.runnerCalls).toHaveLength(1);
  });

  it("keeps protocol failures attached to the requested variant without corrupting a valid variant", async () => {
    const { api, state, root } = fixture();
    state.onRun = (run, args) => {
      if (args.variant.id === "windows") run.scope.variantId = "linux";
    };
    const result = await api.run({ root, suiteId: "alpha" });
    expect(result).toMatchObject({ passed: false, status: "execution-error", exitCode: 2 });
    assert.ok("results" in result && result.results);
    expect(result.results[0]).toMatchObject({ variantId: "linux", passed: true });
    expect(result.results[1]).toMatchObject({ variantId: "windows", passed: false, status: "execution-error" });
    assert.ok("runs" in result.results[1]);
    expect(result.results[1].runs[0].errors).toContainEqual(expect.objectContaining({ code: "scope-mismatch" }));
  });

  it("reports stable insufficient capabilities for a multi-variant suite without labeling inputs stale", async () => {
    const { api, state, root } = fixture();
    state.staticUnavailable = true;
    const result = await api.run({ root, suiteId: "alpha" });
    expect(result).toMatchObject({ passed: false, status: "insufficient", exitCode: 3 });
    assert.ok("results" in result && result.results);
    expect(result.results).toHaveLength(2);
    expect(result.results.every((entry) => entry.status === "insufficient")).toBe(true);
    assert.ok("suites" in result && result.suites);
    expect(result.suites.map((entry) => entry.variantId)).toEqual(["linux", "windows"]);
    expect(state.staticAnalyses).toBe(1);
  });
});

// Persistence is an asynchronous cancellation boundary even for the final shard.
it("does not report a passing single variant after cancellation during its last evidence save", async () => {
  const { api, state, root } = fixture();
  const controller = new AbortController();
  state.onSave = () => controller.abort();
  await expect(api.run({ root, suiteId: "beta", variantId: "default", signal: controller.signal }))
    .rejects.toMatchObject({ code: "ABORT_ERR" });
  expect(state.runnerCalls).toHaveLength(1);
});
