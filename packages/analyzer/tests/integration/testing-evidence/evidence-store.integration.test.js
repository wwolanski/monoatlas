/*
 * @scenario-id analyzer-testing-evidence-store
 * @targets package:analyzer
 * @scenario Analyzer test evidence fingerprints inputs, authenticates local receipts and verifies current execution results.
 * @flow Repository inventory and declared environment → keyed fingerprint → runner receipt → authenticated evidence store → gate evaluation.
 * @expect Changed source, configuration, secret values or untrusted receipts cannot be reported as current trusted evidence.
 */
import { createHmac } from "node:crypto";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseScenarioHeader } from "#src/features/repository/infrastructure/adapters/out/testing-system-inventory.js";
import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import { fingerprintTestInputs } from "#src/features/testing/infrastructure/adapters/out/evidence/fingerprint.js";
import { createFileTestEvidenceStore } from "#src/features/testing/infrastructure/adapters/out/evidence/store.js";

const temporaryDirectories = [];
async function temporaryDirectory() {
  const directory = await mkdtemp(path.join(os.tmpdir(), "monoatlas-test-evidence-"));
  temporaryDirectories.push(directory);
  return directory;
}
afterEach(async () => Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))));

describe("testing evidence adapters", () => {
  it("fingerprints untracked active test/config inputs without following symlinks or exposing secrets", async () => {
    const root = await temporaryDirectory();
    await mkdir(path.join(root, "src"), { recursive: true });
    await mkdir(path.join(root, "tests"), { recursive: true });
    await mkdir(path.join(root, ".monoatlas"), { recursive: true });
    await writeFile(path.join(root, "src/order.js"), "export const total = 2;\n");
    await writeFile(path.join(root, "tests/order.unit.test.js"), "test('total', () => {});\n");
    await writeFile(path.join(root, ".monoatlas/config.yaml"), "testingSystem: current\n");
    await writeFile(path.join(root, "package.json"), "{}\n");
    const secretDirectory = await temporaryDirectory();
    const secretStore = createFileTestEvidenceStore({ directory: secretDirectory });
    const fingerprintSecretValue = secretStore.fingerprintSecretValue;
    const system = { owners: [{ owner: "package:money", root: ".", sourceRoots: ["src"], testRoot: "tests" }] };
    const suite = { id: "money-unit", owner: "package:money", runner: "node-test", runnerVersion: "24.0.0", cwd: ".", files: { include: ["tests/**/*.unit.test.js"], exclude: [] }, timeoutMs: 1000,
      environment: "node", environmentVariables: { API_TOKEN: { classification: "secret", required: false } } };
    const first = await fingerprintTestInputs({ root, system, suite, variant: { id: "linux", shards: ["1/2", "2/2"] }, environment: { API_TOKEN: "first-secret-value" }, fingerprintSecretValue });
    expect(first.inputs.map((entry) => entry.path)).toEqual(expect.arrayContaining(["src/order.js", "tests/order.unit.test.js", ".monoatlas/config.yaml", "package.json"]));
    expect(JSON.stringify(first)).not.toContain("first-secret-value");
    const changedSecret = await fingerprintTestInputs({ root, system, suite, variant: { id: "linux", shards: ["1/2", "2/2"] }, environment: { API_TOKEN: "second-secret-value" }, fingerprintSecretValue });
    expect(changedSecret.value).not.toBe(first.value);
    expect(JSON.stringify(changedSecret)).not.toContain("second-secret-value");
    await expect(fingerprintTestInputs({ root, system, suite, variant: { id: "linux", shards: ["1/2", "2/2"] }, environment: { API_TOKEN: "no-provider-secret" } }))
      .rejects.toMatchObject({ code: "SECRET_ENV_FINGERPRINT_UNAVAILABLE" });
    await writeFile(path.join(root, "tests/order.unit.test.js"), "test('total', () => expect(2).toBe(2));\n");
    const second = await fingerprintTestInputs({ root, system, suite, variant: { id: "linux", shards: ["1/2", "2/2"], shard: "1/2" }, environment: { API_TOKEN: "different-secret" }, fingerprintSecretValue });
    expect(second.value).not.toBe(first.value);
    const link = path.join(root, "src/linked.js");
    await symlink("order.js", link);
    const withLink = await fingerprintTestInputs({ root, system, suite, variant: { id: "linux", shards: ["1/2", "2/2"] }, environment: { API_TOKEN: "different-secret" }, fingerprintSecretValue });
    expect(withLink.inputs.find((entry) => entry.path === "src/linked.js").sha256).not.toBeNull();
  });

  it("authenticates local receipts and never upgrades a foreign JSON document by its own provenance", async () => {
    const root = await temporaryDirectory();
    const directory = path.join(os.tmpdir(), `monoatlas-receipts-${Date.now()}-${Math.random()}`);
    temporaryDirectories.push(directory);
    const store = createFileTestEvidenceStore({ directory });
    expect(await store.read(root)).toEqual([]);
    const record = { apiVersion: "monoatlas.test-run/v1", runId: "local-1", scope: { suiteId: "unit", variantId: "linux" }, finishedAt: "2026-11-11T10:00:00Z" };
    const filename = await store.save(root, record, { origin: "local-execution" });
    expect((await store.read(root))[0].trust.status).toBe("local");
    const envelope = JSON.parse(await readFile(filename, "utf8"));
    envelope.evidence.finishedAt = "2026-11-12T10:00:00Z";
    await writeFile(filename, JSON.stringify(envelope));
    expect((await store.read(root))[0].trust.status).toBe("untrusted");
    const imported = { ...record, runId: "foreign-1", provenance: { origin: "local-execution" } };
    await store.save(root, imported, { origin: "import" });
    expect((await store.read(root)).find((entry) => entry.runId === imported.runId).trust.status).toBe("untrusted");
    const internalDirectory = path.join(root, "internal-evidence");
    await mkdir(internalDirectory);
    const redirectedDirectory = path.join(os.tmpdir(), `monoatlas-receipt-link-${Date.now()}-${Math.random()}`);
    temporaryDirectories.push(redirectedDirectory);
    await symlink(internalDirectory, redirectedDirectory, "dir");
    const redirectedStore = createFileTestEvidenceStore({ directory: redirectedDirectory });
    await expect(redirectedStore.fingerprintSecretValue("secret", root)).rejects.toThrow("outside the analyzed repository");
  });

  it("rejects repository-local read directories before creating them", async () => {
    const root = await temporaryDirectory();
    const directory = path.join(root, "new-cache", "evidence");
    const store = createFileTestEvidenceStore({ directory });

    await expect(store.read(root)).rejects.toThrow("outside the analyzed repository");
    await expect(readdir(path.join(root, "new-cache"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("rejects a symlinked repository receipt directory even when its forged local receipt has a valid HMAC", async () => {
    const root = await temporaryDirectory();
    const internalDirectory = path.join(root, "internal-evidence");
    await mkdir(internalDirectory);
    const key = Buffer.alloc(32, 7);
    const record = { apiVersion: "monoatlas.test-run/v1", runId: "forged-local", scope: { suiteId: "unit", variantId: "linux" } };
    const signature = createHmac("sha256", key).update(JSON.stringify(record)).digest("hex");
    await writeFile(path.join(internalDirectory, ".monoatlas-testing-key"), key, { mode: 0o600 });
    await writeFile(path.join(internalDirectory, `${record.runId}.json`), JSON.stringify({
      apiVersion: "monoatlas.test-store/v1", origin: "local-execution", evidence: record, signature,
    }));

    const redirectedDirectory = path.join(os.tmpdir(), `monoatlas-receipt-link-${Date.now()}-${Math.random()}`);
    temporaryDirectories.push(redirectedDirectory);
    await symlink(internalDirectory, redirectedDirectory, "dir");
    const store = createFileTestEvidenceStore({ directory: redirectedDirectory });

    await expect(store.read(root)).rejects.toThrow("outside the analyzed repository");
  });

  it("does not create an in-repository target through a dangling external symlink", async () => {
    const root = await temporaryDirectory();
    const internalTarget = path.join(root, "created-by-read");
    const redirectedDirectory = path.join(os.tmpdir(), `monoatlas-dangling-receipt-link-${Date.now()}-${Math.random()}`);
    temporaryDirectories.push(redirectedDirectory);
    await symlink(internalTarget, redirectedDirectory, "dir");
    const store = createFileTestEvidenceStore({ directory: path.join(redirectedDirectory, "evidence") });

    await expect(store.read(root)).rejects.toThrow("outside the analyzed repository");
    await expect(readdir(root)).resolves.toEqual([]);
  });
});

describe("testing application use cases", () => {
  it("checks authoritative expected files across disjoint shards and rejects an omitted file", async () => {
    const root = await temporaryDirectory();
    const files = ["tests/a.unit.test.js", "tests/b.unit.test.js"];
    const variant = { id: "linux", shards: ["1/2", "2/2"] };
    const suite = { id: "split", owner: "repository", runner: "node-test", runnerVersion: "24.0.0",
      files: { include: ["tests/*.unit.test.js"], exclude: [] }, variants: [variant],
      requiredCapabilities: [], retryPolicy: { retries: 0 }, coverage: { mode: "none" } };
    const system = { owners: [{ owner: "repository", management: "managed" }], suites: [suite],
      gates: [{ id: "ci", scopeOwners: ["repository"], requiredSuites: [{ suite: suite.id, variants: [variant.id] }],
        requiredCapabilities: [], policy: {} }], requirements: [], quarantine: [] };
    let omitSecondFile = false;
    const receipts = [];
    const api = createTestingUseCases({
      resolveSystem: async () => ({ testingSystem: system }),
      repository: {
        inventory: async () => files.map((filename) => ({ path: filename, role: "test", executable: true, owner: "repository" })),
        fingerprint: async () => ({ value: "a".repeat(64), inputs: [] }),
        evaluate: async () => ({ status: "observed", findings: [] }),
      },
      runner: {
        runTestSuite: async ({ variant: selected, expectedFingerprint }) => {
          const file = files[selected.shard === "1/2" ? 0 : 1];
          const selectedFiles = omitSecondFile && selected.shard === "2/2" ? [] : [file];
          return { apiVersion: "monoatlas.test-run/v1", runId: `run-${selected.shard}`, runner: { id: "node-test", version: "24.0.0" },
            scope: { suiteId: suite.id, variantId: variant.id, shard: selected.shard }, fingerprint: expectedFingerprint,
            observedFingerprint: { value: "b".repeat(64), inputs: [] }, inputsUnchanged: true,
            discovery: { level: "cases", expectedFiles: [], selectedFiles, cases: selectedFiles.map((filename) => ({ id: filename, file: filename })) },
            attempts: selectedFiles.map((filename) => ({ caseId: filename, file: filename, attempt: 1, status: "passed" })),
            execution: { status: "completed", result: "passed", startedAt: "2026-11-11T10:00:00Z", finishedAt: "2026-11-11T10:00:01Z" },
            capabilities: [], errors: [] };
        },
      },
      evidenceStore: { save: async (_root, receipt) => receipts.push(receipt), read: async () => receipts },
    });
    expect((await api.run({ root, suiteId: suite.id, variantId: variant.id })).passed).toBe(true);
    expect((await api.verify({ root, gateId: "ci" })).passed).toBe(true);
    receipts.length = 0;
    omitSecondFile = true;
    const incomplete = await api.run({ root, suiteId: suite.id, variantId: variant.id });
    expect(incomplete.passed).toBe(false);
    expect(incomplete.suites[0].reasons).toContain(`missing-discovered-file:${files[1]}`);
    const gate = await api.verify({ root, gateId: "ci" });
    expect(gate.passed).toBe(false);
    expect(gate.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-028", file: files[1], status: "violation" }));
  });

  it("runs explicit shard adapters, fingerprints before and after, then verifies only the same current run group", async () => {
    const root = await temporaryDirectory();
    const suite = { id: "client-unit", owner: "application:client", runner: "node-test", runnerVersion: "24.0.0", cwd: ".", files: { include: ["tests/**/*.unit.test.js"], exclude: [] }, timeoutMs: 1000,
      environment: "node", participants: [], variants: [{ id: "linux", required: true, project: null, platform: "linux", shards: ["1/2", "2/2"] }],
      coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] }, retryPolicy: { retries: 0 },
      requiredCapabilities: ["inventory", "imports", "quality", "discovery", "results"], prerequisites: [], command: null };
    const system = { apiVersion: "monoatlas.testing-system/v1", owners: [{ owner: suite.owner, management: "managed" }], suites: [suite],
      gates: [{ id: "ci", scopeOwners: [suite.owner], requiredSuites: [{ suite: suite.id, variants: ["linux"] }], requiredCapabilities: [...suite.requiredCapabilities], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [{ id: "checkout-has-result", owner: suite.owner, critical: true, variants: ["linux"], review: { required: true, reviewer: null, reviewedAt: null, scope: null } }], quarantine: [] };
    let revision = 0;
    let staticCapabilityStatus = "observed";
    let staticFindings = [];
    const receipts = [];
    let runNumber = 0;
    const api = createTestingUseCases({
      resolveSystem: async () => ({ testingSystem: system }),
      repository: {
        inventory: async () => [{ path: "tests/src/a.unit.test.js", owner: suite.owner, role: "test",
          scenario: parseScenarioHeader(`/**
 * @scenario-id checkout-result
 * @targets application:client
 * @scenario checkout returns the persisted result.
 * @flow Submit checkout → persist order → show confirmation.
 * @expect The confirmation reflects the persisted order result.
 * @covers checkout-has-result
 */`, { file: "tests/src/a.unit.test.js" }) }],
        fingerprint: async () => ({ algorithm: "sha256", value: revision === 0 ? "f".repeat(64) : "e".repeat(64), inputs: [] }),
        evaluate: async () => ({ status: "observed", findings: staticFindings, capabilitiesBySuite: { [suite.id]: {
          inventory: { status: staticCapabilityStatus }, imports: { status: staticCapabilityStatus }, quality: { status: staticCapabilityStatus },
        } } }),
      },
      runner: {
        discoverTestSuite: async () => ({}),
        runTestSuite: async ({ variant: selected, expectedFingerprint }) => {
          runNumber += 1;
          const startedAt = "2026-11-11T10:00:00Z";
          return { apiVersion: "monoatlas.test-run/v1", runId: `run-${runNumber}`, runner: { id: "node-test", version: "24.0.0" },
            scope: { suiteId: suite.id, variantId: "linux", shard: selected.shard }, fingerprint: expectedFingerprint,
            observedFingerprint: { algorithm: "sha256", value: expectedFingerprint.value, inputs: [] }, inputsUnchanged: true,
            discovery: { level: "cases", expectedFiles: ["tests/src/a.unit.test.js"], selectedFiles: ["tests/src/a.unit.test.js"], cases: [{ id: selected.shard, file: path.join(root, "tests/src/a.unit.test.js"), expectedStatus: "passed" }] },
            attempts: [{ caseId: selected.shard, file: path.join(root, "tests/src/a.unit.test.js"), attempt: 1, status: "passed" }], errors: [],
            capabilities: ["inventory", "imports", "quality"].map((id) => ({ id, status: "unavailable" }))
              .concat([{ id: "discovery", status: "observed" }, { id: "results", status: "observed" }]),
            execution: { status: "completed", result: "passed", startedAt, finishedAt: "2026-11-11T10:00:01Z", exitCode: 0 },
            coverage: { status: "unavailable" }, tool: { id: "node-test", version: "24.0.0" }, limitations: [] };
        },
      },
      evidenceStore: { save: async (_root, receipt) => receipts.push(receipt), read: async () => receipts },
    });
    const result = await api.run({ root, suiteId: suite.id, variantId: "linux" });
    expect(result.passed).toBe(true);
    expect(receipts).toHaveLength(2);
    expect(receipts[0].runGroupId).toBe(receipts[1].runGroupId);
    expect(receipts[0].capabilities.filter(({ id }) => ["inventory", "imports", "quality"].includes(id)).map(({ status }) => status))
      .toEqual(["observed", "observed", "observed"]);
    const withoutReview = await api.verify({ root, gateId: "ci" });
    expect(withoutReview.passed).toBe(false);
    expect(withoutReview.requirements.review.missing).toContain("checkout-has-result");
    expect(withoutReview.findings.filter(({ ruleId }) => ruleId === "TEST-034")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, activeTests: ["tests/src/a.unit.test.js"] }),
    ]);
    expect(withoutReview.findings.filter(({ ruleId }) => ruleId === "TEST-030")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, observed: 2 }),
    ]);
    system.requirements[0].review = { required: true, reviewer: "owner", reviewedAt: "2026-11-11T10:00:00Z", scope: "checkout" };
    const reviewed = await api.verify({ root, gateId: "ci" });
    expect(reviewed.passed).toBe(true);
    expect(reviewed.requirements.requirements[0].linkedTests).toEqual(["tests/src/a.unit.test.js"]);
    expect(reviewed.requirements.requirements[0].freshRuns).toHaveLength(2);
    expect(reviewed.requirements.requirements[0].missingVariants).toEqual([]);
    staticFindings = [
      { ruleId: "TEST-020", passed: false, status: "violation", enabled: false, severity: "error" },
      { ruleId: "TEST-021", passed: false, status: "violation", enabled: true, severity: "warning" },
    ];
    expect((await api.verify({ root, gateId: "ci" })).passed).toBe(true);
    staticFindings = [];
    for (const receipt of receipts) receipt.attempts[0].status = "skipped";
    const skipped = await api.verify({ root, gateId: "ci" });
    const disabledSkipRule = projectTestingEvidenceFindings({ system, findings: skipped.findings, rules: { "TEST-031": false } });
    expect(skipped.passed).toBe(false);
    expect(disabledSkipRule.findings.filter(({ ruleId }) => ruleId === "TEST-031")).toEqual([
      expect.objectContaining({ passed: false, enabled: false }), expect.objectContaining({ passed: false, enabled: false }),
    ]);
    expect(disabledSkipRule.diagnostics.filter(({ ruleId }) => ruleId === "TEST-031")).toEqual([]);
    for (const receipt of receipts) receipt.attempts[0].status = "passed";
    const forged = await api.verify({ root, gateId: "ci", evidence: receipts.map((receipt) => ({ ...receipt, trust: { status: "local" } })) });
    expect(forged.passed).toBe(false);
    expect(forged.suites[0].reasons).toContain("untrusted-origin");
    expect(forged.findings.filter(({ ruleId }) => ruleId === "TEST-030")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, observed: 2 }),
    ]);
    staticCapabilityStatus = "unavailable";
    const unsupportedStaticCapability = await api.run({ root, suiteId: suite.id, variantId: "linux" });
    expect(unsupportedStaticCapability.passed).toBe(false);
    expect(unsupportedStaticCapability.suites[0].reasons).toContain("capability-unavailable:imports");
    revision = 1;
    const stale = await api.verify({ root, gateId: "ci" });
    expect(stale.passed).toBe(false);
    expect(stale.suites[0].reasons).toContain("stale-fingerprint");
    expect(stale.findings.filter(({ ruleId }) => ruleId === "TEST-034")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, activeTests: ["tests/src/a.unit.test.js"] }),
    ]);
    expect(stale.findings.filter(({ ruleId }) => ruleId === "TEST-030")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, observed: 2 }),
    ]);
  });
});
