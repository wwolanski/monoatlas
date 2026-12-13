import type { TestingSystemGate, TestingSystemModel as System, TestingSuiteDeclaration as Suite, TestingVariant as Variant } from "#src/features/architecture/index.js";
import { matchesPathGlob } from "#src/features/architecture/primitives.js";
import type { EvidenceFinding } from "#src/features/testing/application/finding-controls.js";
import { aggregateRuntimeRuns, evaluateBehaviorRequirements, evaluateTestCoverage, evaluateTestDiscovery, evaluateTestExecution, evaluateTestingGate, latestTestRunGroup, mergeTestCoverageReports } from "#src/features/testing/domain/test-evidence.js";
import type { RuntimeEvidence, RuntimeFingerprint, TestCoverageReport } from "#src/features/testing/domain/test-evidence.js";
import { diffTestingInputs } from "#src/features/testing/domain/testing-input-diff.js";

type AsyncValue<T> = T | Promise<T>;
type Snapshot = RuntimeFingerprint & { value: string; execution?: unknown };
type Request = { suite: Suite; variant: Variant };
type Model = System | { testingSystem: System };
interface Checkpoint {
  generation?: string;
  generationFingerprint?: Snapshot;
  fingerprints: Record<string, Snapshot>;
}
type ScenarioFacts = { requirementRefs?: readonly string[] };
export type InventoryFile = {
  path: string;
  role: string;
  owner?: string | null;
  executable?: boolean;
  sha256?: string;
  scenario?: { facts?: ScenarioFacts | null } | null;
  scenarioFacts?: ScenarioFacts | null;
};
type Capabilities = Readonly<Record<string, {status: string; reason?: string; reasons?: readonly unknown[]}>>;
interface StaticResult {
  status?: string;
  findings?: readonly EvidenceFinding[];
  capabilitiesBySuite?: Readonly<Record<string, Capabilities>>;
}
interface RunScope {suiteId: string; variantId: string; shard: string}
type Run = RuntimeEvidence & {
  runnerFingerprint?: RuntimeFingerprint | null;
  inputChanges?: ReturnType<typeof diffTestingInputs>;
  scope?: Partial<RunScope>;
  tool?: object | null;
  coverage?: {files?: readonly object[]; format?: string; data?: TestCoverageReport | null} | null;
};
type Receipt = Run & {apiVersion: string; runId: string};
interface UseCaseInput {
  root: string;
  config?: unknown;
  suiteId?: string;
  variantId?: string;
  gateId?: string;
  filename?: string;
  scope?: string;
  evidence?: unknown;
  force?: boolean;
  source?: string;
  signal?: AbortSignal;
  onProgress?: (event: Partial<RunScope> & {phase: string; gateId?: string}) => void;
}
export interface TestInvocation {
  root: string;
  system: System;
  suite: Suite;
  variant: Variant & {shard: string};
  signal?: AbortSignal;
  expectedFingerprint: Snapshot;
  inventory?: readonly InventoryFile[];
}
interface TestingDependencies {
  resolveSystem: (root: string, config?: unknown) => AsyncValue<Model>;
  createRunGroupId?: () => string;
  verifyImported?: (evidence: unknown, context: {source: string}) => AsyncValue<boolean>;
  repository: {
    inventory(root: string, system: System): AsyncValue<readonly InventoryFile[]>;
    fingerprint(root: string, system: System, suite: Suite, variant: Variant): AsyncValue<Snapshot>;
    fingerprints?(root: string, system: System, requests: readonly Request[]): AsyncValue<readonly Snapshot[]>;
    checkpoint?(root: string, system: System, requests: readonly Request[], selectedRequests: readonly Request[]): AsyncValue<{
      generation: string; generationFingerprint: Snapshot; fingerprints: readonly Snapshot[];
    }>;
    prepare?(model: Model, system: System, files?: readonly InventoryFile[], options?: {signal?: AbortSignal}): AsyncValue<{files: readonly InventoryFile[]; staticResult: StaticResult}>;
    evaluate?(model: Model, system: System, files: readonly InventoryFile[], options?: {signal?: AbortSignal}): AsyncValue<StaticResult>;
  };
  runner: {
    discoverTestSuite(input: TestInvocation): AsyncValue<Receipt>;
    runTestSuite(input: TestInvocation): AsyncValue<Receipt>;
  };
  evidenceStore?: {
    save(root: string, receipt: Receipt, provenance: {origin: string; verified?: boolean}): AsyncValue<unknown>;
    read(root: string): AsyncValue<readonly Run[]>;
  };
}

function isReceipt(value: unknown): value is Receipt {
  return typeof value === "object" && value !== null && "apiVersion" in value && value.apiVersion === "monoatlas.test-run/v1" && "runId" in value && typeof value.runId === "string";
}
function isRun(value: unknown): value is Run {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const STATUS_CODE: Readonly<Record<string, 0 | 1 | 2 | 3>> = Object.freeze({ passed: 0, observed: 0, "not-required": 0, failed: 1, "configuration-error": 2, "execution-error": 2, insufficient: 3, stale: 3, partial: 3, "not-declared": 3 });
const exitCodeFor = (status: string) => STATUS_CODE[status] ?? 3;
const findSuite = (system: System, id?: string) => system.suites.find((entry) => entry.id === id);
const expectedSuiteFiles = (suite: Suite, files: readonly InventoryFile[]) => files.filter((file) => (file.executable || file.role === "test") &&
  suite.files.include.some((pattern) => matchesPathGlob(file.path, pattern)) &&
  !suite.files.exclude.some((pattern) => matchesPathGlob(file.path, pattern))).map(({ path }) => path);
function groupDiscovery(runs: readonly Run[], expectedFiles: readonly string[]) {
  return { level: runs.some((run) => run.discovery?.level === "unknown") ? "unknown"
    : runs.every((run) => run.discovery?.level === "files") ? "files" : "dynamic",
  expectedFiles: [...expectedFiles], selectedFiles: [...new Set(runs.flatMap((run) => run.discovery?.selectedFiles ?? []))],
  cases: runs.flatMap((run) => run.discovery?.cases ?? []) };
}
function repositoryRelativePath(filename: unknown, root: string) {
  if (typeof filename !== "string" || !filename.trim()) return null;
  const value = filename.replace(/\\/g, "/");
  const repository = typeof root === "string" ? root.replace(/\\/g, "/").replace(/\/$/, "") : "";
  let relative = value;
  if (repository && (value === repository || value.startsWith(`${repository}/`))) relative = value.slice(repository.length).replace(/^\//, "");
  else if (value.startsWith("/") || /^[a-z]:\//i.test(value)) return null;
  const parts = [];
  for (const part of relative.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join("/") : null;
}

type VariantResult = { status: string; reused?: boolean } & ({ runs: readonly Run[] } | { passed: boolean });
type OperationResult = {
  status: string;
  exitCode: number;
  passed?: boolean;
  runs?: readonly Run[];
  results?: readonly VariantResult[];
  findings?: readonly EvidenceFinding[];
  suites?: ReturnType<typeof evaluateTestingGate>["suites"];
  limitations?: readonly string[];
  apiVersion?: string;
  [key: string]: unknown;
};
interface TestingUseCases {
  inspect(input: UseCaseInput): Promise<OperationResult>;
  discover(input: UseCaseInput): Promise<OperationResult>;
  run(input: UseCaseInput): Promise<OperationResult>;
  runGate(input: UseCaseInput): Promise<OperationResult>;
  verify(input: UseCaseInput): Promise<OperationResult>;
  importEvidence(input: UseCaseInput): Promise<OperationResult>;
}

/** Compose read-only inspection and explicit discovery/run/verify ports. No operation executes during construction. */
export function createTestingUseCases({ resolveSystem, repository, runner, evidenceStore, verifyImported, createRunGroupId }: TestingDependencies): TestingUseCases {
  if (typeof resolveSystem !== "function" || !repository || !runner) throw new TypeError("Testing use cases require system, repository, and runner adapters.");
  let sequence = 0;
  const newRunGroupId = createRunGroupId ?? (() => `local-${Date.now()}-${++sequence}`);
  const context = async ({ root, config, signal }: UseCaseInput) => {
    checkSignal(signal);
    const model = await resolveSystem(root, config);
    const system = "apiVersion" in model && model.apiVersion === "monoatlas.testing-system/v1" ? model : "testingSystem" in model ? model.testingSystem : undefined;
    if (!system) throw new TypeError("The repository has no complete testingSystem declaration.");
    return { model, system };
  };
  const fingerprint = (root: string, system: System, suite: Suite, variant: Variant) => repository.fingerprint(root, system, suite, variant);
  const variantFor = (suite: Suite | undefined, id?: string) => suite?.variants?.find((entry) => entry.id === id);
  const inventory = (root: string, system: System) => repository.inventory(root, system);
  const normalizeRun = (run: Receipt, expected: Snapshot, after: Snapshot, runGroupId: string, requested: RunScope & {root: string}, staticCapabilities: Capabilities = {}): Receipt => {
    const errors = [...(run.errors ?? [])];
    const normalizeFile = (filename: unknown) => {
      const relative = repositoryRelativePath(filename, requested.root);
      if (!relative) errors.push({ code: "invalid-runner-file", phase: "protocol", message: "Runner reported a file outside the repository scope." });
      return relative;
    };
    const normalizeCase = <T extends { file?: string | null }>(entry: T) => ({ ...entry, file: normalizeFile(entry.file) });
    const discovery = run.discovery ? { ...run.discovery,
      ...(Array.isArray(run.discovery.selectedFiles) ? { selectedFiles: run.discovery.selectedFiles.map(normalizeFile) } : {}),
      ...(Array.isArray(run.discovery.expectedFiles) ? { expectedFiles: run.discovery.expectedFiles.map(normalizeFile) } : {}),
      ...(Array.isArray(run.discovery.cases) ? { cases: run.discovery.cases.map(normalizeCase) } : {}),
    } : run.discovery;
    const runnerHash = run.fingerprint?.value ?? run.fingerprint?.sha256;
    if (!runnerHash) errors.push({ code: "missing-runner-fingerprint", phase: "protocol", message: "The runner did not report the inputs it observed." });
    else if (runnerHash !== expected.value) errors.push({ code: "fingerprint-mismatch", phase: "protocol", message: "Runner inputs differ from the repository fingerprint." });
    const runScope = run.scope ?? {};
    if (runScope.suiteId !== requested.suiteId || runScope.variantId !== requested.variantId || runScope.shard !== requested.shard) {
      errors.push({ code: "scope-mismatch", phase: "protocol", message: "Runner report does not identify the requested suite, variant, and shard." });
    }
    if (!run.runId || run.apiVersion !== "monoatlas.test-run/v1") errors.push({ code: "missing-run-identity", phase: "protocol", message: "Runner report is missing its versioned run identity." });
    if (!run.observedFingerprint) errors.push({ code: "missing-observed-fingerprint", phase: "protocol", message: "Runner adapter did not report its own before/after input fingerprint." });
    const inputsUnchanged = expected.value === after.value && run.inputsUnchanged !== false;
    const capabilities = new Map((run.capabilities ?? []).map((entry) => [entry.id, entry]));
    for (const capability of ["inventory", "imports", "quality"]) {
      const observation = staticCapabilities[capability];
      if (!observation || !capabilities.has(capability)) continue;
      const status = observation.status === "observed" && inputsUnchanged && runnerHash === expected.value ? "observed" : "unavailable";
      capabilities.set(capability, { id: capability, status, source: "current-static-analysis",
        ...(status === "unavailable" ? { reason: observation.status === "observed" ? "run-inputs-changed" : observation.reason ?? "static-capability-unavailable" } : {}),
        ...(observation.status === "unavailable" && observation.reasons?.length ? { reasons: observation.reasons } : {}) });
    }
    return { ...run, discovery,
      ...(Array.isArray(run.attempts) ? { attempts: run.attempts.map(normalizeCase) } : {}),
      ...(Array.isArray(run.cases) ? { cases: run.cases.map(normalizeCase) } : {}),
      runGroupId, runnerFingerprint: run.fingerprint, fingerprint: expected, inputChanges: diffTestingInputs(expected, after),
      capabilities: [...capabilities.values()],
      inputsUnchanged, errors, trust: { status: "local", source: "monoatlas-runner" } };
  };

  const requestKey = ({ suite, variant }: Request) => `${suite.id}:${variant.id}`;
  const gateRequests = (system: System, gate: TestingSystemGate) => gate.requiredSuites.flatMap((requirement) => {
    const suite = findSuite(system, requirement.suite);
    return requirement.variants.map((id) => {
      const variant = variantFor(suite, id);
      if (!suite || !variant) throw new TypeError("Gate requires an unknown suite or variant.");
      return { suite, variant };
    });
  });
  const checkpoint = async (root: string, system: System, requests: readonly Request[], selectedRequests = requests): Promise<Checkpoint> => {
    if (repository.checkpoint) {
      const { generation, generationFingerprint, fingerprints } = await repository.checkpoint(root, system, requests, selectedRequests);
      return { generation, generationFingerprint,
        fingerprints: Object.fromEntries(selectedRequests.map((request, index) => [requestKey(request), fingerprints[index]])) };
    }
    const values = repository.fingerprints ? await repository.fingerprints(root, system, requests)
      : await Promise.all(requests.map(({ suite, variant }) => Promise.resolve(fingerprint(root, system, suite, variant))));
    return { fingerprints: Object.fromEntries(requests.map((request, index) => [requestKey(request), values[index]])) };
  };
  const sameGeneration = (before: Checkpoint, after: Checkpoint) => before.generation && after.generation ? before.generation === after.generation
    : Object.keys(before.fingerprints).every((key) => before.fingerprints[key]?.value === after.fingerprints[key]?.value);
  const checkSignal = (signal?: AbortSignal) => {
    if (signal?.aborted) throw Object.assign(new Error("Test operation cancelled."), { code: "ABORT_ERR" });
  };
  const generationChanges = (before: Checkpoint, after: Checkpoint) => diffTestingInputs(before.generationFingerprint, after.generationFingerprint);
  type Prepared = Awaited<ReturnType<typeof prepare>>;
  const staleResult = (prepared: Prepared, inputChanges = prepared.inputChanges) => ({
    apiVersion: "monoatlas.test-gate/v1", status: "stale", passed: false, exitCode: 3,
    freshness: { status: "stale" }, reasons: ["inputs-changed-during-session"], session: prepared.statistics,
    ...(inputChanges ? { inputChanges } : {}),
  });
  async function prepare(input: UseCaseInput, model: Model, system: System, requests: readonly Request[]) {
    checkSignal(input.signal);
    input.onProgress?.({ phase: "fingerprint" });
    const before = await checkpoint(input.root, system, requests);
    checkSignal(input.signal);
    input.onProgress?.({ phase: "inventory" });
    let files;
    let staticResult: StaticResult;
    input.onProgress?.({ phase: "static-analysis" });
    if (repository.prepare) ({ files, staticResult } = await repository.prepare(model, system, undefined, { signal: input.signal }));
    else {
      files = await inventory(input.root, system);
      staticResult = await repository.evaluate?.(model, system, files, { signal: input.signal }) ?? {};
    }
    checkSignal(input.signal);
    const after = await checkpoint(input.root, system, requests, []);
    checkSignal(input.signal);
    const current = sameGeneration(before, after);
    return { model, system, requests, files, staticResult, ...before, current, inputChanges: current ? null : generationChanges(before, after),
      statistics: { staticAnalyses: 1, variants: requests.length, runnerConcurrency: 1 } };
  }
  async function runPrepared({ root, suiteId, variantId, signal, onProgress }: UseCaseInput, prepared: Prepared) {
    if (!prepared.current) return staleResult(prepared);
    const { system, files: staticFiles, staticResult } = prepared;
    const suite = findSuite(system, suiteId);
    const variant = variantFor(suite, variantId);
    if (!suite || !variant || !suiteId || !variantId) throw new TypeError("Unknown prepared suite or variant.");
    const results: Receipt[] = [];
    const runGroupId = newRunGroupId();
    let current = true;
    let inputChanges = null;
    for (const shard of variant.shards?.length ? variant.shards : ["default"]) {
      checkSignal(signal);
      onProgress?.({ phase: "fingerprint", suiteId, variantId, shard });
      const beforeAll = await checkpoint(root, system, prepared.requests, [{ suite, variant }]);
      if (!sameGeneration(prepared, beforeAll)) return { ...staleResult(prepared, generationChanges(prepared, beforeAll)), suiteId, variantId, runs: results };
      const before = beforeAll.fingerprints[`${suiteId}:${variantId}`];
      const shardVariant = { ...variant, shard };
      onProgress?.({ phase: "runner", suiteId, variantId, shard });
      checkSignal(signal);
      const run = await runner.runTestSuite({ root, system, suite, variant: shardVariant, signal, expectedFingerprint: before, inventory: staticFiles });
      const afterAll = await checkpoint(root, system, prepared.requests, [{ suite, variant }]);
      checkSignal(signal);
      current = sameGeneration(prepared, afterAll);
      const after = afterAll.fingerprints[`${suiteId}:${variantId}`];
      const normalized = normalizeRun({ ...run, inputsUnchanged: current && run.inputsUnchanged !== false }, before, after, runGroupId,
        { root, suiteId, variantId, shard }, staticResult.capabilitiesBySuite?.[suiteId] ?? {});
      results.push(normalized);
      onProgress?.({ phase: "evidence", suiteId, variantId, shard });
      await evidenceStore?.save(root, normalized, { origin: "local-execution" });
      checkSignal(signal);
      if (!current) {
        inputChanges = generationChanges(prepared, afterAll);
        break;
      }
    }
    const summary = aggregateRuntimeRuns(results, suiteId, variantId);
    const aggregate = summary && { ...summary, discovery: groupDiscovery(results, expectedSuiteFiles(suite, staticFiles)) };
    const execution = evaluateTestExecution({ suite, variant, evidence: aggregate, expectedFingerprint: aggregate?.fingerprint ?? undefined, quarantine: system.quarantine });
    return { apiVersion: "monoatlas.test-gate/v1", status: current ? execution.status : "stale", passed: current && execution.passed, suiteId, variantId,
      fingerprint: aggregate?.fingerprint, runs: results, suites: [{ suiteId, variantId, ...execution }], limitations: execution.limitations,
      ...(inputChanges ? { inputChanges } : {}), exitCode: current ? exitCodeFor(execution.status) : 3 };
  }

  async function verifyPrepared({ root, config, gateId, evidence, scope = "all", signal, onProgress }: UseCaseInput, prepared?: Prepared) {
    const { model, system } = prepared ?? await context({ root, config });
    const gate = system.gates.find((entry) => entry.id === gateId);
    if (!gate || !gateId) return { apiVersion: "monoatlas.test-gate/v1", status: "configuration-error", passed: false, exitCode: 2, reasons: ["unknown-gate"] };
    const suppliedRuns: Run[] | null = evidence === undefined ? null : (Array.isArray(evidence) ? evidence : [evidence]).filter(isRun);
    const storedRuns = suppliedRuns ?? await evidenceStore?.read(root) ?? [];
    const runs: readonly Run[] = suppliedRuns ? await Promise.all(suppliedRuns.map(async (entry) => {
      const verified = typeof verifyImported === "function" && await verifyImported(entry, { source: "verify-argument" });
      return { ...entry, trust: { status: verified ? "verified-ci" : "untrusted", source: "verify-argument" } };
    })) : storedRuns;
    const requests = gateRequests(system, gate);
    prepared ??= await prepare({ root, config, signal, onProgress }, model, system, requests);
    if (!prepared.current) return staleResult(prepared);
    checkSignal(signal);
    const expectedFingerprints = prepared.fingerprints;
    const gateResult = evaluateTestingGate({ system, gateId, runs, expectedFingerprints, selectedScope: scope });
    const observed = prepared;
    const inventoryFiles = observed?.files ?? await inventory(root, system);
    const selectedRuns = gate.requiredSuites.flatMap(({ suite, variants }) => variants.flatMap((variantId) =>
      latestTestRunGroup(runs, suite, variantId, expectedFingerprints[`${suite}:${variantId}`])));
    const coverage = [];
    for (const requirement of gate.requiredSuites) for (const variantId of requirement.variants) {
      const suite = findSuite(system, requirement.suite);
      if (!suite || suite.coverage?.mode === "none") continue;
      const shardRuns = selectedRuns.filter((run) => run.scope?.suiteId === suite.id && run.scope?.variantId === variantId);
      const reports = shardRuns.map((run) => {
        const coverage = run.coverage?.data ?? run.coverage;
        const files = (coverage?.files ?? []).filter((file): file is TestCoverageReport["files"][number] =>
          "path" in file && typeof file.path === "string");
        return { ...coverage, files, fingerprint: run.fingerprint ?? undefined, tool: run.tool ? {...run.tool} : undefined,
          format: run.coverage?.format ?? run.coverage?.data?.format };
      });
      const report = mergeTestCoverageReports(reports);
      const evaluated = evaluateTestCoverage({ policy: suite.coverage,
        sources: inventoryFiles.filter((entry) => entry.owner === suite.owner && entry.role === "production"), report,
        expectedFingerprint: expectedFingerprints[`${suite.id}:${variantId}`] });
      coverage.push({ ...evaluated, suiteId: suite.id, variantId, owner: suite.owner,
        findings: (evaluated.findings ?? []).map((finding) => ({ ...finding, suiteId: suite.id, variantId, owner: suite.owner })) });
    }
    const tests = inventoryFiles.filter((entry) => entry.role === "test").map((entry) => ({ id: repositoryRelativePath(entry.path, root) ?? entry.path,
      path: repositoryRelativePath(entry.path, root) ?? entry.path,
      covers: entry.scenario?.facts?.requirementRefs ?? entry.scenarioFacts?.requirementRefs ?? [], status: "active" }));
    const caseToFile = new Map(selectedRuns.flatMap((run) => (run.discovery?.cases ?? [])
      .map((testCase) => [testCase.id, repositoryRelativePath(testCase.file, root)])));
    const testRuns = selectedRuns.flatMap((run) => {
      const cases = new Map<string, NonNullable<Run["attempts"]>[number][]>();
      for (const attempt of run.attempts ?? []) {
        if (!attempt.caseId) continue;
        const current = cases.get(attempt.caseId) ?? [];
        current.push(attempt);
        cases.set(attempt.caseId, current);
      }
      return [...cases].map(([caseId, attempts]) => {
        const statuses = attempts.map((attempt) => attempt.status);
        const status = statuses.at(-1);
        const quarantined = system.quarantine.some((entry) => entry.suite === run.scope?.suiteId && entry.variant === run.scope?.variantId &&
          entry.caseId === caseId && Date.parse(entry.expiresAt) > Date.now() && entry.reason && entry.maintainer && entry.issue);
        return { id: caseId, testId: caseId, file: repositoryRelativePath(attempts.at(-1)?.file, root) ?? caseToFile.get(caseId), status,
          variantId: run.scope?.variantId, fresh: run.fingerprint?.value === expectedFingerprints[`${run.scope?.suiteId}:${run.scope?.variantId}`]?.value,
          flaky: statuses.includes("failed") && status === "passed", quarantined };
      });
    });
    const scopedRequirements = system.requirements.filter((requirement) => gate.scopeOwners.includes(requirement.owner));
    const requirements = evaluateBehaviorRequirements({ requirements: scopedRequirements, tests, runs: testRuns });
    const modeledFiles = inventoryFiles.filter((entry) => entry.role === "test").map((entry) => entry.path);
    const discoveryFindings = gate.requiredSuites.flatMap(({ suite: suiteId, variants }) => variants.flatMap((variantId) => {
      const suite = findSuite(system, suiteId);
      const group = selectedRuns.filter((run) => run.scope?.suiteId === suiteId && run.scope?.variantId === variantId);
      if (!suite) throw new TypeError("Unknown gate suite.");
      return evaluateTestDiscovery({ suite, discovery: groupDiscovery(group, expectedSuiteFiles(suite, inventoryFiles)), modeledFiles }).findings;
    }));
    const skippedCases = selectedRuns.flatMap((run) => (run.attempts ?? []).filter((attempt) => ["skipped", "todo", "expected-failure"].includes(attempt.status))
      .map((attempt) => ({ ruleId: "TEST-031", caseId: attempt.caseId, file: repositoryRelativePath(attempt.file, root), passed: false, status: "violation", observed: attempt.status })));
    const findings = [...discoveryFindings, ...skippedCases,
      ...coverage.flatMap((entry) => entry.findings ?? []), ...(requirements.findings ?? []).map((finding) => ({ ...finding,
        owner: scopedRequirements.find(({ id }) => id === finding.id)?.owner }))];
    const failedCoverage = coverage.some((item) => !item.passed);
    const failedRequirements = gate.requiredCapabilities?.some((id: string) => id === "behavior-requirements") && requirements.status !== "passed" ||
      requirements.requirements.some((requirement) => !requirement.passed || requirement.reviewRequired && !requirement.reviewed);
    const staticResult = observed?.staticResult ?? await repository.evaluate?.(model, system, inventoryFiles) ?? { findings: [] };
    const staticFailures = (staticResult.findings ?? []).filter((finding) => finding.enabled !== false && !finding.excepted &&
      (!finding.severity || finding.severity === "error") && (finding.passed === false || finding.status === "violation"));
    const staticFailure = staticResult.status === "failed" || staticFailures.length > 0;
    const passed = gateResult.passed && !failedCoverage && !failedRequirements && !staticFailure && !findings.some((finding) => finding.status === "violation");
    const ruleFailure = staticFailure || findings.some((finding) => finding.status === "violation");
    const suiteFailure = gateResult.suites.some((entry) => entry.status === "failed");
    const status = gateResult.status === "configuration-error" || gateResult.status === "execution-error" ? gateResult.status
      : gateResult.status === "partial" ? "partial" : passed ? "passed" : ruleFailure || suiteFailure ? "failed" : "insufficient";
    return { apiVersion: "monoatlas.test-gate/v1", ...gateResult, status, passed, findings: [...findings, ...staticFailures], coverage, requirements,
      runs: selectedRuns,
      freshness: { status: gateResult.suites.some((entry) => entry.reasons.includes("stale-fingerprint") || entry.reasons.includes("inputs-changed-during-run")) ? "stale"
        : selectedRuns.length > 0 && gateResult.suites.every((entry) => !entry.reasons.some((reason) => /missing-execution|missing-fingerprint|missing-shard/.test(reason))) ? "current" : "unknown" },
      provenance: { trust: selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "local") ? "local"
        : selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "verified-ci") ? "verified-ci" : "mixed-or-untrusted" },
      static: staticResult, limitations: [...(gateResult.limitations ?? []), ...coverage.flatMap((entry) => entry.limitations ?? []), ...requirements.limitations, ...(requirements.status === "not-declared" ? ["behavior-requirements-not-declared"] : [])],
      exitCode: exitCodeFor(status) };
  }

  return {
    async inspect({ root, config, filename, signal }: UseCaseInput) {
      const { model, system } = await context({ root, config });
      const prepared = repository.prepare ? await repository.prepare(model, system, undefined, { signal }) : null;
      const files = prepared?.files ?? await inventory(root, system);
      const discovery = { level: "files", expectedFiles: files.filter((file) => file.role === "test").map((file) => file.path), selectedFiles: [], cases: [] };
      const staticResult = prepared?.staticResult ?? await repository.evaluate?.(model, system, files) ?? { findings: [] };
      const file = filename ? files.find((entry) => entry.path === filename) : null;
      checkSignal(signal);
      const status = staticResult.status === "failed" ? "failed" : "observed";
      return { apiVersion: "monoatlas.testing-inspection/v1", status, files, ...(file ? { file } : {}),
        static: staticResult, discovery, exitCode: exitCodeFor(staticResult.status ?? "observed") };
    },
    async discover({ root, config, suiteId, variantId, signal }: UseCaseInput) {
      const { system } = await context({ root, config });
      const suite = findSuite(system, suiteId);
      const variant = variantFor(suite, variantId);
      if (!suite || !variant || !suiteId || !variantId) return { status: "configuration-error", exitCode: 2, errors: ["unknown-suite-or-variant"] };
      const expected = await fingerprint(root, system, suite, variant);
      checkSignal(signal);
      const results = [];
      for (const shard of variant.shards?.length ? variant.shards : ["default"]) {
        const shardVariant = { ...variant, shard };
        checkSignal(signal);
        const result = await runner.discoverTestSuite({ root, system, suite, variant: shardVariant, signal, expectedFingerprint: expected });
        const current = await fingerprint(root, system, suite, variant);
        checkSignal(signal);
        results.push(normalizeRun(result, expected, current, `discovery-${newRunGroupId()}`, { root, suiteId, variantId, shard }));
      }
      const discovered = results.flatMap((entry) => entry.discovery?.selectedFiles ?? []);
      const files = await inventory(root, system);
      const modeled = files.filter((entry) => entry.role === "test").map((entry) => entry.path);
      const staticDiscovery = [evaluateTestDiscovery({ suite, discovery: groupDiscovery(results, expectedSuiteFiles(suite, files)), modeledFiles: modeled })];
      const discoveryFailed = staticDiscovery.some((entry) => entry.findings.some((finding) => finding.status === "violation"));
      const executionFailed = results.some((entry) => entry.errors?.length);
      const incomplete = results.some((entry) => entry.inputsUnchanged === false) || staticDiscovery.some((entry) => entry.status === "unknown");
      const exitCode = executionFailed ? 2 : discoveryFailed ? 1 : incomplete ? 3 : 0;
      return { apiVersion: "monoatlas.test-discovery/v1", suiteId, variantId, runs: results, selectedFiles: [...new Set(discovered)].sort(),
        findings: staticDiscovery.flatMap((entry) => entry.findings),
        status: exitCode === 0 ? "observed" : exitCode === 1 ? "failed" : exitCode === 2 ? "execution-error" : "insufficient", exitCode };
    },
    async run(input: UseCaseInput) {
      const { model, system } = await context(input);
      const suite = findSuite(system, input.suiteId);
      const variants = suite?.variants.filter((variant) => input.variantId ? variant.id === input.variantId : variant.required) ?? [];
      if (!suite || !variants.length) return { status: "configuration-error", exitCode: 2, errors: ["unknown-suite-or-variant"] };
      const requests = variants.map((variant) => ({ suite, variant }));
      const prepared = await prepare(input, model, system, requests);
      const results = [];
      for (const { variant } of requests) {
        const result = await runPrepared({ ...input, variantId: variant.id }, prepared);
        results.push(result);
        if (result.status === "stale") break;
      }
      if (results.length === 1) return { ...results[0], session: prepared.statistics };
      const exitCode = results.some((entry) => entry.exitCode === 2) ? 2 : results.some((entry) => entry.exitCode === 1) ? 1
        : results.some((entry) => entry.exitCode !== 0) ? 3 : 0;
      const stale = results.find((entry) => entry.status === "stale");
      return { apiVersion: "monoatlas.test-gate/v1", status: exitCode === 0 ? "passed" : exitCode === 1 ? "failed" : exitCode === 2 ? "execution-error" : stale ? "stale" : "insufficient",
        passed: exitCode === 0, exitCode, results, runs: results.flatMap((entry) => "runs" in entry ? entry.runs : []),
        ...(stale?.inputChanges ? { inputChanges: stale.inputChanges } : {}),
        suites: results.flatMap((entry) => "suites" in entry ? entry.suites : []), session: prepared.statistics };
    },
    async runGate(input: UseCaseInput) {
      const { model, system } = await context(input);
      const gate = system.gates.find((entry) => entry.id === input.gateId);
      if (!gate) return { apiVersion: "monoatlas.test-gate/v1", status: "configuration-error", passed: false, exitCode: 2, reasons: ["unknown-gate"] };
      const requests = gateRequests(system, gate);
      const prepared = await prepare(input, model, system, requests);
      if (!prepared.current) return staleResult(prepared);
      const initial = await verifyPrepared(input, prepared);
      if (!("suites" in initial)) return initial;
      const results = [];
      for (const { suite, variant } of requests) {
        checkSignal(input.signal);
        const previous = initial.suites.find((entry) => entry.suiteId === suite.id && entry.variantId === variant.id);
        const previousRuns = initial.runs.filter((run) => run.scope?.suiteId === suite.id && run.scope?.variantId === variant.id);
        const capabilitiesObserved = previousRuns.length > 0 && previousRuns.every((run) => (gate.requiredCapabilities ?? []).every((id) =>
          (run.capabilities ?? []).some((capability) => capability.id === id && capability.status === "observed")));
        if (!input.force && previous?.passed && capabilitiesObserved) {
          input.onProgress?.({ phase: "reuse", suiteId: suite.id, variantId: variant.id });
          results.push({ ...previous, reused: true, runs: previousRuns });
          continue;
        }
        const result = await runPrepared({ ...input, suiteId: suite.id, variantId: variant.id }, prepared);
        results.push({ ...result, reused: false });
        if (result.status === "stale") return { ...staleResult(prepared, result.inputChanges), gateId: gate.id, results, runs: results.flatMap((entry) => "runs" in entry ? entry.runs : []) };
      }
      input.onProgress?.({ phase: "verify", gateId: gate.id });
      const fingerprints = await checkpoint(input.root, system, requests);
      checkSignal(input.signal);
      if (!sameGeneration(prepared, fingerprints)) return { ...staleResult(prepared, generationChanges(prepared, fingerprints)), gateId: gate.id, results, runs: results.flatMap((entry) => "runs" in entry ? entry.runs : []) };
      const verified = await verifyPrepared(input, { ...prepared, fingerprints: fingerprints.fingerprints });
      checkSignal(input.signal);
      return { ...verified, results, session: prepared.statistics };
    },
    verify: (input: UseCaseInput) => verifyPrepared(input),
    async importEvidence({ root, evidence, source = "user-import" }: UseCaseInput) {
      if (!evidenceStore?.save || !isReceipt(evidence)) return { status: "configuration-error", exitCode: 2 };
      const verified = typeof verifyImported === "function" && await verifyImported(evidence, { source });
      const { provenance, trust, ...observations } = evidence;
      void provenance;
      void trust;
      const imported = { ...observations,
        trust: { status: verified ? "verified-ci" : "untrusted", source } };
      const path = await evidenceStore.save(root, imported, { origin: verified ? "verified-import" : "import", verified: Boolean(verified) });
      return { apiVersion: "monoatlas.test-import/v1", status: imported.trust.status, evidencePath: path, exitCode: verified ? 0 : 3 };
    },
  };
}
