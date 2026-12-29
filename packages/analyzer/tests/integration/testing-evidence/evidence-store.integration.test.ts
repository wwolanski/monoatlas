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

import type { TestingSuiteDeclaration, TestingSystemDeclaration, TestingSystemModel, TestingVariant } from "#src/features/architecture/index.js";
import { parseScenarioHeader } from "#src/features/repository/infrastructure/observation/testing-system-scenario.js";
import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import type { EvidenceFinding } from "#src/features/testing/application/finding-controls.types.js";
import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import { fingerprintTestInputs } from "#src/features/testing/infrastructure/evidence/fingerprint.js";
import { createFileTestEvidenceStore } from "#src/features/testing/infrastructure/evidence/store.js";

const temporaryDirectories: string[] = [];
type UseCaseApi = ReturnType<typeof createTestingUseCases>;
type RunResponse = Awaited<ReturnType<UseCaseApi["run"]>>;
type PassingRunResponse = RunResponse & { passed: boolean };
type RunResponseWithSuites = PassingRunResponse & { suites: readonly { reasons: readonly string[] }[] };
type VerifyResponse = Awaited<ReturnType<UseCaseApi["verify"]>>;
type DetailedVerifyResponse = VerifyResponse & {
  findings: readonly EvidenceFinding[];
  suites: readonly { reasons: readonly string[] }[];
  requirements: {
    review?: { missing: readonly string[] };
    requirements: readonly { linkedTests: readonly string[]; freshRuns: readonly unknown[]; missingVariants: readonly string[] }[];
  };
};
type EvidenceStore = NonNullable<Parameters<typeof createTestingUseCases>[0]["evidenceStore"]>;
type TestReceipt = Parameters<EvidenceStore["save"]>[1];

function isPassingRunResponse(response: RunResponse): response is PassingRunResponse {
  return "passed" in response && typeof response.passed === "boolean";
}

function requirePassingRun(response: RunResponse): PassingRunResponse {
  if (!isPassingRunResponse(response)) throw new TypeError("Expected a test-run evaluation result.");
  return response;
}

function isRunResponseWithSuites(response: RunResponse): response is RunResponseWithSuites {
  return isPassingRunResponse(response) && Array.isArray(response.suites) && response.suites.every((suite: unknown) =>
    isRecord(suite) && Array.isArray(suite.reasons) && suite.reasons.every((reason: unknown) => typeof reason === "string"));
}

function requireRunWithSuites(response: RunResponse): RunResponseWithSuites {
  if (!isRunResponseWithSuites(response)) throw new TypeError("Expected a test-run result with suite evaluations.");
  return response;
}

function isDetailedVerification(response: VerifyResponse): response is DetailedVerifyResponse {
  if (!Array.isArray(response.findings) || !response.findings.every(isEvidenceFinding) || !Array.isArray(response.suites) ||
      !response.suites.every((suite: unknown) => isRecord(suite) && Array.isArray(suite.reasons) && suite.reasons.every((reason: unknown) => typeof reason === "string")) ||
      !isRecord(response.requirements) ||
      !Array.isArray(response.requirements.requirements) ||
      !response.requirements.requirements.every((entry: unknown) => isRecord(entry) && isStringArray(entry.linkedTests) &&
        Array.isArray(entry.freshRuns) && isStringArray(entry.missingVariants)) ||
      (Object.hasOwn(response.requirements, "review") && (!isRecord(response.requirements.review) || !isStringArray(response.requirements.review.missing)))) return false;
  return true;
}

function requireDetailedVerification(response: VerifyResponse): DetailedVerifyResponse {
  if (!isDetailedVerification(response)) throw new TypeError("Expected a detailed testing-gate result.");
  return response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === "string");
}

function isEvidenceFinding(value: unknown): value is EvidenceFinding {
  return isRecord(value) && typeof value.ruleId === "string";
}

interface ReceiptEnvelope {
  [key: string]: unknown;
  evidence: Record<string, unknown> & { finishedAt: string };
}

function parseReceiptEnvelope(contents: string): ReceiptEnvelope {
  const parsed: unknown = JSON.parse(contents);
  if (!isRecord(parsed) || !isRecord(parsed.evidence) || typeof parsed.evidence.finishedAt !== "string") {
    throw new TypeError("Receipt file has an invalid evidence envelope.");
  }
  return { ...parsed, evidence: { ...parsed.evidence, finishedAt: parsed.evidence.finishedAt } };
}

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
    expect(first.inputs?.map((entry) => entry.path)).toEqual(expect.arrayContaining(["src/order.js", "tests/order.unit.test.js", ".monoatlas/config.yaml", "package.json"]));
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
    expect(withLink.inputs.find((entry) => entry.path === "src/linked.js")?.sha256).not.toBeNull();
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
    const envelope = parseReceiptEnvelope(await readFile(filename, "utf8"));
    envelope.evidence.finishedAt = "2026-11-12T10:00:00Z";
    await writeFile(filename, JSON.stringify(envelope));
    expect((await store.read(root))[0].trust.status).toBe("untrusted");
    const imported = { ...record, runId: "foreign-1", provenance: { origin: "local-execution" } };
    await store.save(root, imported, { origin: "import" });
    expect((await store.read(root)).find((entry) => entry.runId === imported.runId)?.trust?.status).toBe("untrusted");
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
  it("reports TEST-032 as unavailable for preflight failure and as a violation for a missing denominator file", async () => {
    const root = await temporaryDirectory();
    const suite = { id: "client-unit", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: "24.0.0",
      bridgeVersion: null, cwd: ".", config: null, command: null, timeoutMs: 120_000, environment: "node", participants: [],
      prerequisites: [], files: { include: ["tests/*.unit.test.js"], exclude: [] },
      variants: [{ id: "default", required: true, project: null, platform: "any", shards: ["default"] }],
      requiredCapabilities: [], retryPolicy: { retries: 0 },
      coverage: { mode: "report", metrics: ["lines"], thresholds: {}, include: ["src/**/*.js"], exclude: [] } } satisfies TestingSuiteDeclaration;
    const system = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null,
        root: ".", ownerKind: "repository", units: [], unitPaths: {} }], suites: [{ ...suite, ownerRoot: null }],
      gates: [{ id: "ci", scopeOwners: ["repository"], requiredSuites: [{ suite: suite.id, variants: ["default"] }],
        requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [], quarantine: [], deviations: [] } satisfies TestingSystemModel;
    const fingerprint = { algorithm: "sha256", value: "a".repeat(64), inputs: [] };
    const api = createTestingUseCases({
      resolveSystem: () => ({ testingSystem: system }),
      repository: {
        inventory: () => [
          { path: "src/covered.js", role: "production", owner: "repository" },
          { path: "src/unreported.js", role: "production", owner: "repository" },
          { path: "tests/client.unit.test.js", role: "test", owner: "repository" },
        ],
        fingerprint: () => fingerprint,
        evaluate: () => ({ status: "observed", findings: [] }),
      },
      runner: { discoverTestSuite: () => { throw new Error("Discovery is not requested by this verification test."); },
        runTestSuite: () => { throw new Error("Execution is not requested by this verification test."); } },
      evidenceStore: { save: () => undefined, read: () => [] },
    });
    const evidence = (overrides: Record<string, unknown> = {}) => ({ apiVersion: "monoatlas.test-run/v1", runId: "run-1",
      suiteId: suite.id, variantId: "default", scope: { suiteId: suite.id, variantId: "default", shard: "default" },
      fingerprint, status: "completed", execution: { status: "completed", result: "passed" },
      discovery: { level: "cases", selectedFiles: ["tests/client.unit.test.js"], cases: [{ id: "client-case", file: "tests/client.unit.test.js" }] },
      cases: [{ id: "client-case", file: "tests/client.unit.test.js", status: "passed" }], capabilities: [], errors: [], ...overrides });

    const interrupted = requireDetailedVerification(await api.verify({ root, gateId: "ci", evidence: evidence({
      status: "execution-error", errors: [{ phase: "preflight", code: "TEST_RUNNER_PREFLIGHT" }],
    }) }));
    expect(interrupted.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-032", status: "unavailable", passed: null,
      message: expect.stringContaining("runner preflight failed: TEST_RUNNER_PREFLIGHT") }));

    const incomplete = requireDetailedVerification(await api.verify({ root, gateId: "ci", evidence: evidence({ coverage: { files: [] } }) }));
    expect(incomplete.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-032", status: "violation", passed: false,
      missing: expect.arrayContaining(["src/unreported.js"]), message: expect.stringContaining("Coverage denominator is incomplete") }));
  });

  it("checks authoritative expected files across disjoint shards and rejects an omitted file", async () => {
    const root = await temporaryDirectory();
    const files = ["tests/a.unit.test.js", "tests/b.unit.test.js"];
    const variant = { id: "linux", required: true, project: null, platform: "linux", shards: ["1/2", "2/2"] } satisfies TestingVariant;
    const suite = { id: "split", owner: "repository", kind: "unit", runner: "node-test", runnerVersion: "24.0.0",
      bridgeVersion: null, cwd: ".", config: null, command: null, timeoutMs: 120_000, environment: "node", participants: [],
      prerequisites: [], files: { include: ["tests/*.unit.test.js"], exclude: [] }, variants: [variant],
      requiredCapabilities: [], retryPolicy: { retries: 0 }, coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } } satisfies TestingSuiteDeclaration;
    const system = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [{ owner: "repository", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null,
        root: ".", ownerKind: "repository", units: [], unitPaths: {} }], suites: [{ ...suite, ownerRoot: null }],
      gates: [{ id: "ci", scopeOwners: ["repository"], requiredSuites: [{ suite: suite.id, variants: [variant.id] }],
        requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }], requirements: [], quarantine: [], deviations: [] } satisfies TestingSystemModel;
    let omitSecondFile = false;
    const receipts: TestReceipt[] = [];
    const api = createTestingUseCases({
      resolveSystem: () => ({ testingSystem: system }),
      repository: {
        inventory: () => files.map((filename) => ({ path: filename, role: "test", executable: true, owner: "repository" })),
        fingerprint: () => ({ value: "a".repeat(64), inputs: [] }),
        evaluate: () => ({ status: "observed", findings: [] }),
      },
      runner: {
        discoverTestSuite: () => { throw new Error("Discovery is not requested by this run test."); },
        runTestSuite: ({ variant: selected, expectedFingerprint }) => {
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
      evidenceStore: { save: (_root, receipt) => { receipts.push(receipt); }, read: () => receipts },
    });
    expect(requirePassingRun(await api.run({ root, suiteId: suite.id, variantId: variant.id })).passed).toBe(true);
    expect(requireDetailedVerification(await api.verify({ root, gateId: "ci" })).passed).toBe(true);
    receipts.length = 0;
    omitSecondFile = true;
    const incomplete = requireRunWithSuites(await api.run({ root, suiteId: suite.id, variantId: variant.id }));
    expect(incomplete.passed).toBe(false);
    expect(incomplete.suites[0].reasons).toContain(`missing-discovered-file:${files[1]}`);
    const gate = requireDetailedVerification(await api.verify({ root, gateId: "ci" }));
    expect(gate.passed).toBe(false);
    expect(gate.findings).toContainEqual(expect.objectContaining({ ruleId: "TEST-028", file: files[1], status: "violation" }));
  });

  it("runs explicit shard adapters, fingerprints before and after, then verifies only the same current run group", async () => {
    const root = await temporaryDirectory();
    const review: TestingSystemDeclaration["requirements"][number]["review"] = { required: true, reviewer: null, reviewedAt: null, scope: null };
    const suite = { id: "client-unit", owner: "application:client", kind: "unit", runner: "node-test", runnerVersion: "24.0.0", bridgeVersion: null, cwd: ".", config: null, files: { include: ["tests/**/*.unit.test.js"], exclude: [] }, timeoutMs: 1000,
      environment: "node", participants: [], variants: [{ id: "linux", required: true, project: null, platform: "linux", shards: ["1/2", "2/2"] }],
      coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] }, retryPolicy: { retries: 0 },
      requiredCapabilities: ["inventory", "imports", "quality", "discovery", "results"], prerequisites: [], command: null } satisfies TestingSuiteDeclaration;
    const system = { apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [{ owner: suite.owner, sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null,
        root: ".", ownerKind: "application", units: [], unitPaths: {} }], suites: [{ ...suite, ownerRoot: null }],
      gates: [{ id: "ci", scopeOwners: [suite.owner], requiredSuites: [{ suite: suite.id, variants: ["linux"] }], requiredCapabilities: [...suite.requiredCapabilities], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [{ id: "checkout-has-result", owner: suite.owner, description: "Checkout persists its result.", critical: true, variants: ["linux"], review }], quarantine: [], deviations: [] } satisfies TestingSystemModel;
    let revision = 0;
    let staticCapabilityStatus = "observed";
    let staticFindings: EvidenceFinding[] = [];
    const receipts: TestReceipt[] = [];
    let runNumber = 0;
    const api = createTestingUseCases({
      resolveSystem: () => ({ testingSystem: system }),
      repository: {
        inventory: () => [{ path: "tests/src/a.unit.test.js", owner: suite.owner, role: "test",
          scenario: parseScenarioHeader(`/**
 * @scenario-id checkout-result
 * @targets application:client
 * @scenario checkout returns the persisted result.
 * @flow Submit checkout → persist order → show confirmation.
 * @expect The confirmation reflects the persisted order result.
 * @covers checkout-has-result
 */`, { file: "tests/src/a.unit.test.js" }) }],
        fingerprint: () => ({ algorithm: "sha256", value: revision === 0 ? "f".repeat(64) : "e".repeat(64), inputs: [] }),
        evaluate: () => ({ status: "observed", findings: staticFindings, capabilitiesBySuite: { [suite.id]: {
          inventory: { status: staticCapabilityStatus }, imports: { status: staticCapabilityStatus }, quality: { status: staticCapabilityStatus },
        } } }),
      },
      runner: {
        discoverTestSuite: () => { throw new Error("Discovery is not requested by this run test."); },
        runTestSuite: ({ variant: selected, expectedFingerprint }) => {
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
            coverage: { files: [] }, tool: { id: "node-test", version: "24.0.0" }, limitations: [] };
        },
      },
      evidenceStore: { save: (_root, receipt) => { receipts.push(receipt); }, read: () => receipts },
    });
    const run = async (input: Parameters<typeof api.run>[0]) => requirePassingRun(await api.run(input));
    const verify = async (input: Parameters<typeof api.verify>[0]) => requireDetailedVerification(await api.verify(input));
    const result = await run({ root, suiteId: suite.id, variantId: "linux" });
    expect(result.passed).toBe(true);
    expect(receipts).toHaveLength(2);
    expect(receipts[0].runGroupId).toBe(receipts[1].runGroupId);
    expect(receipts[0].capabilities?.filter(({ id }) => ["inventory", "imports", "quality"].includes(id)).map(({ status }) => status))
      .toEqual(["observed", "observed", "observed"]);
    const withoutReview = await verify({ root, gateId: "ci" });
    expect(withoutReview.passed).toBe(false);
    expect(withoutReview.requirements.review?.missing).toContain("checkout-has-result");
    expect(withoutReview.findings.filter(({ ruleId }) => ruleId === "TEST-034")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, activeTests: ["tests/src/a.unit.test.js"] }),
    ]);
    expect(withoutReview.findings.filter(({ ruleId }) => ruleId === "TEST-030")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, observed: 2 }),
    ]);
    system.requirements[0].review = { required: true, reviewer: "owner", reviewedAt: "2026-11-11T10:00:00Z", scope: "checkout" };
    const reviewed = await verify({ root, gateId: "ci" });
    expect(reviewed.passed).toBe(true);
    expect(reviewed.requirements.requirements[0].linkedTests).toEqual(["tests/src/a.unit.test.js"]);
    expect(reviewed.requirements.requirements[0].freshRuns).toHaveLength(2);
    expect(reviewed.requirements.requirements[0].missingVariants).toEqual([]);
    staticFindings = [
      { ruleId: "TEST-020", passed: false, status: "violation", enabled: false, severity: "error" },
      { ruleId: "TEST-021", passed: false, status: "violation", enabled: true, severity: "warning" },
    ];
    expect((await verify({ root, gateId: "ci" })).passed).toBe(true);
    staticFindings = [];
    receipts.splice(0, receipts.length, ...receipts.map((receipt) => ({ ...receipt,
      attempts: receipt.attempts?.map((attempt) => ({ ...attempt, status: "skipped" })) })));
    const skipped = await verify({ root, gateId: "ci" });
    const projectionSystem: Pick<TestingSystemModel, "owners" | "suites"> = {
      owners: [{ owner: suite.owner, sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null,
        root: ".", ownerKind: "application", units: [], unitPaths: {} }],
      suites: [{ ...suite, ownerRoot: null }],
    };
    const disabledSkipRule = projectTestingEvidenceFindings({ system: projectionSystem, findings: skipped.findings, rules: { "TEST-031": false } });
    expect(skipped.passed).toBe(false);
    expect(disabledSkipRule.findings.filter(({ ruleId }) => ruleId === "TEST-031")).toEqual([
      expect.objectContaining({ passed: false, enabled: false }), expect.objectContaining({ passed: false, enabled: false }),
    ]);
    expect(disabledSkipRule.diagnostics.filter(({ ruleId }) => ruleId === "TEST-031")).toEqual([]);
    receipts.splice(0, receipts.length, ...receipts.map((receipt) => ({ ...receipt,
      attempts: receipt.attempts?.map((attempt) => ({ ...attempt, status: "passed" })) })));
    const forged = await verify({ root, gateId: "ci", evidence: receipts.map((receipt) => ({ ...receipt, trust: { status: "local" } })) });
    expect(forged.passed).toBe(false);
    expect(forged.suites[0].reasons).toContain("untrusted-origin");
    expect(forged.findings.filter(({ ruleId }) => ruleId === "TEST-030")).toEqual([
      expect.objectContaining({ status: "observed", passed: true, observed: 2 }),
    ]);
    staticCapabilityStatus = "unavailable";
    const unsupportedStaticCapability = requireRunWithSuites(await api.run({ root, suiteId: suite.id, variantId: "linux" }));
    expect(unsupportedStaticCapability.passed).toBe(false);
    expect(unsupportedStaticCapability.suites[0].reasons).toContain("capability-unavailable:imports");
    revision = 1;
    const stale = await verify({ root, gateId: "ci" });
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
