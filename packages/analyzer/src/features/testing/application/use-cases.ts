import { managedVitestSuiteIds, matchesTestingSuiteFile, resolveTestingExecutionPolicyRuleIds, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { TestingSystemGate, TestingSystemModel, TestingSuiteDeclaration, TestingVariant } from "#src/features/architecture/index.js";
import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import type { EvidenceFinding } from "#src/features/testing/application/finding-controls.types.js";
import type { InventoryFile, Receipt, Run, RunScope, Snapshot, TestSuiteRunnerPort } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import { describeTestSuites } from "#src/features/testing/application/suite-inspection.js";
import type { UseCaseInput } from "#src/features/testing/application/use-cases.types.js";
import type { TestBudgetInputs } from "#src/features/testing/domain/test-budget.types.js";
import { evaluateVitestExecutionPolicy } from "#src/features/testing/domain/test-evidence-policy.js";
import { aggregateRuntimeRuns, evaluateBehaviorRequirements, evaluateTestCoverage, evaluateTestDiscovery, evaluateTestExecution, evaluateTestingGate, latestTestRunGroup, mergeTestCoverageReports, unavailableTestCoverage } from "#src/features/testing/domain/test-evidence.js";
import type { TestCoverageReport } from "#src/features/testing/domain/test-evidence.types.js";
import { diffTestingInputs } from "#src/features/testing/domain/testing-input-diff.js";

type AsyncValue<T> = T | Promise<T>;
type Request = { suite: TestingSuiteDeclaration; variant: TestingVariant };
type Model = TestingSystemModel | { testingSystem: TestingSystemModel };
interface Checkpoint {
  generation?: string;
  generationFingerprint?: Snapshot;
  fingerprints: Record<string, Snapshot>;
}
type Capabilities = Readonly<Record<string, {status: string; reason?: string; reasons?: readonly unknown[]}>>;
interface StaticResult {
  status?: string;
  findings?: readonly EvidenceFinding[];
  capabilitiesBySuite?: Readonly<Record<string, Capabilities>>;
}
interface TestingDependencies {
  resolveSystem: (root: string, config?: unknown) => AsyncValue<Model>;
  readBudgetInputs?: () => TestBudgetInputs;
  createRunGroupId?: () => string;
  verifyImported?: (evidence: unknown, context: {source: string}) => AsyncValue<boolean>;
  repository: {
    inventory(root: string, system: TestingSystemModel): AsyncValue<readonly InventoryFile[]>;
    fingerprint(root: string, system: TestingSystemModel, suite: TestingSuiteDeclaration, variant: TestingVariant): AsyncValue<Snapshot>;
    fingerprints?(root: string, system: TestingSystemModel, requests: readonly Request[]): AsyncValue<readonly Snapshot[]>;
    checkpoint?(root: string, system: TestingSystemModel, requests: readonly Request[], selectedRequests: readonly Request[]): AsyncValue<{
      generation: string; generationFingerprint: Snapshot; fingerprints: readonly Snapshot[];
    }>;
    prepare?(model: Model, system: TestingSystemModel, files?: readonly InventoryFile[], options?: {signal?: AbortSignal}): AsyncValue<{files: readonly InventoryFile[]; staticResult: StaticResult}>;
    evaluate?(model: Model, system: TestingSystemModel, files: readonly InventoryFile[], options?: {signal?: AbortSignal}): AsyncValue<StaticResult>;
  };
  runner: TestSuiteRunnerPort;
  evidenceStore?: {
    save(root: string, receipt: Receipt, provenance: {origin: string; verified?: boolean}): AsyncValue<unknown>;
    read(root: string): AsyncValue<readonly Run[]>;
  };
}

function isReceipt(value: unknown): value is Receipt {
  return typeof value === "object" && value !== null && "apiVersion" in value && value.apiVersion === "monoatlas.test-run/v1" && "runId" in value && typeof value.runId === "string" && value.runId.trim().length > 0;
}
function isRun(value: unknown): value is Run {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const PROFILE_RULE_IDS = ["TEST-046", "TEST-047", "TEST-048", "TEST-049"] as const;
const EXECUTION_RULE_IDS = [...PROFILE_RULE_IDS, "TEST-053", "TEST-054", "TEST-055"] as const;
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function configuredEvidenceControls(config: unknown) {
  const top = record(config);
  const tooling = record(top.tooling);
  const model = record(top.model);
  const applications = Array.isArray(model.applications) ? model.applications.filter((application) =>
    record(application).id && typeof record(application).id === "string") as {id: string; rules?: object}[] : [];
  return { rules: typeof tooling.rules === "object" && tooling.rules !== null ? tooling.rules : {}, applications };
}
function projectPolicyFindings<T extends EvidenceFinding>(findings: readonly T[], system: TestingSystemModel, config: unknown) {
  const controls = configuredEvidenceControls(config);
  return projectTestingEvidenceFindings({ findings, system, rules: controls.rules, applications: controls.applications }).findings;
}
function enabledPolicyRuleIds(system: TestingSystemModel, config: unknown): Readonly<Record<string, readonly (typeof EXECUTION_RULE_IDS)[number][]>> {
  const profiled = new Set(resolveVitestPolicy(system) ? managedVitestSuiteIds(system) : []);
  const probes = system.suites.flatMap((suite) => {
    const active = new Set<string>(resolveTestingExecutionPolicyRuleIds(system, suite.id));
    if (profiled.has(suite.id)) for (const id of PROFILE_RULE_IDS) active.add(id);
    return EXECUTION_RULE_IDS.filter((id) => active.has(id)).map((ruleId) => ({
      ruleId, suiteId: suite.id, owner: suite.owner, status: "unavailable", passed: null,
    }));
  });
  const projected = projectPolicyFindings(probes, system, config);
  const output: Record<string, (typeof EXECUTION_RULE_IDS)[number][]> = {};
  for (const finding of projected) if (finding.suiteId && finding.enabled !== false) {
    const enabled = output[finding.suiteId] ?? [];
    if (!enabled.includes(finding.ruleId)) enabled.push(finding.ruleId);
    output[finding.suiteId] = enabled;
  }
  return output;
}
function withPolicyControls(evaluation: ReturnType<typeof evaluateVitestExecutionPolicy>, system: TestingSystemModel, config: unknown): ReturnType<typeof evaluateVitestExecutionPolicy> {
  const findings = projectPolicyFindings(evaluation.findings, system, config);
  const required = findings.filter((finding) => finding.enabled !== false && finding.severity === "error");
  const status = required.some(({status}) => status === "execution-error") ? "execution-error"
    : required.some(({passed}) => passed === false) ? "failed"
      : required.some(({status}) => status === "stale") ? "stale"
        : required.some(({passed}) => passed === null) ? "insufficient"
          : findings.some(({status}) => ["violation", "unavailable", "stale", "execution-error"].includes(String(status))) ? "warning"
            : evaluation.status === "not-applicable" ? "not-applicable" : "passed";
  return { ...evaluation, status, passed: status === "passed" || status === "warning" || status === "not-applicable", findings };
}
function policyForTarget(evaluation: ReturnType<typeof evaluateVitestExecutionPolicy>, suiteId: string, variantId: string,
  system: TestingSystemModel, config: unknown) {
  const findings = evaluation.findings.filter((finding) => finding.suiteId === suiteId && finding.variantId === variantId);
  const status: ReturnType<typeof evaluateVitestExecutionPolicy>["status"] = findings.length ? "passed" : "not-applicable";
  return withPolicyControls({ ...evaluation, status, passed: true, findings }, system, config);
}
function statusWithPolicy(status: string, policy: ReturnType<typeof withPolicyControls>) {
  return status === "configuration-error" || status === "execution-error" ? status
    : policy.status === "execution-error" ? "execution-error"
      : status === "failed" || policy.status === "failed" ? "failed"
        : status === "stale" || policy.status === "stale" ? "stale"
          : status === "insufficient" || policy.status === "insufficient" ? "insufficient" : status;
}

const STATUS_CODE: Readonly<Record<string, 0 | 1 | 2 | 3>> = Object.freeze({ passed: 0, observed: 0, "not-required": 0, failed: 1, "configuration-error": 2, "execution-error": 2, insufficient: 3, stale: 3, partial: 3, "not-declared": 3 });
const exitCodeFor = (status: string) => STATUS_CODE[status] ?? 3;
const findSuite = (system: TestingSystemModel, id?: string) => system.suites.find((entry) => entry.id === id);
const expectedSuiteFiles = (suite: TestingSuiteDeclaration, files: readonly InventoryFile[]) => files.filter((file) => (file.executable || file.role === "test") &&
  matchesTestingSuiteFile(suite, file.path)).map(({ path }) => path);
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
type SuiteOperationResult = Omit<ReturnType<typeof evaluateTestingGate>["suites"][number], "status"> & {
  status: string;
  vitestExecutionPolicy?: ReturnType<typeof evaluateVitestExecutionPolicy>;
};
type OperationResult = {
  status: string;
  exitCode: number;
  passed?: boolean;
  runs?: readonly Run[];
  results?: readonly VariantResult[];
  findings?: readonly EvidenceFinding[];
  suites?: readonly SuiteOperationResult[];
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

function createTestingSession({ resolveSystem, repository, runner, evidenceStore, createRunGroupId }: TestingDependencies) {
  if (typeof resolveSystem !== "function" || !repository || !runner) throw new TypeError("Testing use cases require system, repository, and runner adapters.");
  let sequence = 0;
  const newRunGroupId = createRunGroupId ?? (() => `local-${Date.now()}-${++sequence}`);
  const context = async ({ root, config, signal }: UseCaseInput) => {
    checkSignal(signal);
    const model = await resolveSystem(root, config);
    const system = "apiVersion" in model && (model.apiVersion === "monoatlas.testing-system/v1" || model.apiVersion === "monoatlas.testing-system/v2" || model.apiVersion === "monoatlas.testing-system/v3") ? model : "testingSystem" in model ? model.testingSystem : undefined;
    if (!system) throw new TypeError("The repository has no complete testingSystem declaration.");
    return { model, system };
  };
  const fingerprint = (root: string, system: TestingSystemModel, suite: TestingSuiteDeclaration, variant: TestingVariant) => repository.fingerprint(root, system, suite, variant);
  const variantFor = (suite: TestingSuiteDeclaration | undefined, id?: string) => suite?.variants?.find((entry) => entry.id === id);
  const inventory = (root: string, system: TestingSystemModel) => repository.inventory(root, system);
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
    const scopeMismatch = runScope.suiteId !== requested.suiteId || runScope.variantId !== requested.variantId || runScope.shard !== requested.shard ||
      (run.suiteId !== undefined && run.suiteId !== requested.suiteId) || (run.variantId !== undefined && run.variantId !== requested.variantId);
    if (scopeMismatch) {
      errors.push({ code: "scope-mismatch", phase: "protocol", message: "Runner report does not identify the requested suite, variant, and shard." });
    }
    if (typeof run.runId !== "string" || !run.runId.trim() || run.apiVersion !== "monoatlas.test-run/v1") errors.push({ code: "missing-run-identity", phase: "protocol", message: "Runner report is missing its versioned run identity." });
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
    // Keep an invalid receipt on the requested variant so it cannot replace another variant's valid result.
    return { ...run, discovery, ...(scopeMismatch ? {
      runnerScope: runScope, suiteId: requested.suiteId, variantId: requested.variantId,
      scope: { ...runScope, suiteId: requested.suiteId, variantId: requested.variantId, shard: requested.shard },
    } : {}),
      ...(Array.isArray(run.attempts) ? { attempts: run.attempts.map(normalizeCase) } : {}),
      ...(Array.isArray(run.cases) ? { cases: run.cases.map(normalizeCase) } : {}),
      runGroupId, runnerFingerprint: run.fingerprint, fingerprint: expected, inputChanges: diffTestingInputs(expected, after),
      capabilities: [...capabilities.values()],
      inputsUnchanged, errors, trust: { status: "local", source: "monoatlas-runner" } };
  };

  const requestKey = ({ suite, variant }: Request) => `${suite.id}:${variant.id}`;
  const gateRequests = (system: TestingSystemModel, gate: TestingSystemGate) => gate.requiredSuites.flatMap((requirement) => {
    const suite = findSuite(system, requirement.suite);
    return requirement.variants.map((id) => {
      const variant = variantFor(suite, id);
      if (!suite || !variant) throw new TypeError("Gate requires an unknown suite or variant.");
      return { suite, variant };
    });
  });
  const checkpoint = async (root: string, system: TestingSystemModel, requests: readonly Request[], selectedRequests = requests): Promise<Checkpoint> => {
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
  async function prepare(input: UseCaseInput, model: Model, system: TestingSystemModel, requests: readonly Request[]) {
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
  async function runPrepared({ root, config, suiteId, variantId, signal, onProgress }: UseCaseInput, prepared: Prepared) {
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
      const run = await runner.runTestSuite({ root, system, suite, variant: shardVariant, executionPolicy: suite.executionPolicy, vitestPolicy: resolveVitestPolicy(system),
        signal, expectedFingerprint: before, inventory: staticFiles });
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
    const vitestExecutionPolicy = withPolicyControls(evaluateVitestExecutionPolicy({ system, runs: results,
      expectedFingerprints: { [`${suiteId}:${variantId}`]: aggregate?.fingerprint ?? {} }, enabledRuleIds: enabledPolicyRuleIds(system, config),
      targets: [{ suiteId, variantId }] }), system, config);
    const suitePolicy = policyForTarget(vitestExecutionPolicy, suiteId, variantId, system, config);
    const protocolFailure = results.some((run) => run.errors?.some(({ phase }) => phase === "protocol"));
    const status = !current ? "stale" : protocolFailure ? "execution-error" : statusWithPolicy(execution.status, suitePolicy);
    return { apiVersion: "monoatlas.test-gate/v1", status, passed: status === "passed", suiteId, variantId,
      fingerprint: aggregate?.fingerprint, runs: results, suites: [{ suiteId, variantId, ...execution,
        status, passed: execution.passed && suitePolicy.passed, vitestExecutionPolicy: suitePolicy }], vitestExecutionPolicy,
      findings: vitestExecutionPolicy.findings, limitations: [...execution.limitations, ...vitestExecutionPolicy.limitations],
      ...(inputChanges ? { inputChanges } : {}), exitCode: exitCodeFor(status) };
  }

  return { context, fingerprint, variantFor, inventory, normalizeRun, newRunGroupId, requestKey, gateRequests, checkpoint,
    sameGeneration, checkSignal, generationChanges, staleResult, prepare, runPrepared };
}

type TestingSession = ReturnType<typeof createTestingSession>;

function createGateVerifier({ repository, evidenceStore, verifyImported }: TestingDependencies, session: TestingSession) {
  const { context, inventory, gateRequests, prepare, staleResult, checkSignal } = session;
  async function verifyPrepared({ root, config, gateId, evidence, scope = "all", signal, onProgress }: UseCaseInput, prepared?: Awaited<ReturnType<TestingSession["prepare"]>>) {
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
    const vitestExecutionPolicy = withPolicyControls(evaluateVitestExecutionPolicy({ system, runs, expectedFingerprints,
      enabledRuleIds: enabledPolicyRuleIds(system, config),
      targets: requests.map(({ suite, variant }) => ({ suiteId: suite.id, variantId: variant.id })) }), system, config);
    const policySuites = gateResult.suites.map((entry) => {
      const suitePolicy = policyForTarget(vitestExecutionPolicy, entry.suiteId, entry.variantId, system, config);
      const status = statusWithPolicy(entry.status, suitePolicy);
      return { ...entry, status, passed: entry.passed && suitePolicy.passed, vitestExecutionPolicy: suitePolicy };
    });
    const evaluateCoverage = () => {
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
        const preflight = shardRuns.flatMap((run) => (run.errors ?? [])
          .filter((error) => error.phase === "preflight").map((error) => error.code || "TEST_RUNNER_PREFLIGHT"));
        const evaluated = preflight.length || !shardRuns.length || shardRuns.some((run) => !run.coverage) ||
          report.status === "unavailable" || report.status === "missing"
          ? unavailableTestCoverage(preflight)
          : evaluateTestCoverage({ policy: suite.coverage,
            sources: inventoryFiles.filter((entry) => entry.owner === suite.owner && entry.role === "production"), report,
            expectedFingerprint: expectedFingerprints[`${suite.id}:${variantId}`] });
        coverage.push({ ...evaluated, suiteId: suite.id, variantId, owner: suite.owner,
          findings: (evaluated.findings ?? []).map((finding) => ({ ...finding, suiteId: suite.id, variantId, owner: suite.owner })) });
      }
      return coverage;
    };
    const coverage = evaluateCoverage();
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
      // A missing or stale shard cannot prove that the runner omitted a declared file.
      const evaluated = gateResult.suites.find((entry) => entry.suiteId === suiteId && entry.variantId === variantId);
      if (!group.length || !evaluated) return [];
      const incomplete = evaluated.status === "execution-error" ||
        evaluated.reasons.some((reason) => /stale-fingerprint|missing-shard|inputs-changed|missing-execution|incomplete-shard|unexpected-shard|duplicate-shard/.test(reason));
      return evaluateTestDiscovery({ suite, discovery: groupDiscovery(group, expectedSuiteFiles(suite, inventoryFiles)), modeledFiles }).findings
        .filter((finding) => !incomplete || finding.status === "observed");
    }));
    const skippedCases = selectedRuns.flatMap((run) => (run.attempts ?? []).filter((attempt) => ["skipped", "todo", "expected-failure"].includes(attempt.status))
      .map((attempt) => ({ ruleId: "TEST-031", caseId: attempt.caseId, file: repositoryRelativePath(attempt.file, root), passed: false, status: "violation", observed: attempt.status })));
    const findings = [...discoveryFindings, ...skippedCases, ...vitestExecutionPolicy.findings,
      ...coverage.flatMap((entry) => entry.findings ?? []), ...(requirements.findings ?? []).map((finding) => ({ ...finding,
        owner: scopedRequirements.find(({ id }) => id === finding.id)?.owner }))];
    const failedCoverage = coverage.some((item) => !item.passed);
    const failedRequirements = gate.requiredCapabilities?.some((id: string) => id === "behavior-requirements") && requirements.status !== "passed" ||
      requirements.requirements.some((requirement) => !requirement.passed || requirement.reviewRequired && !requirement.reviewed);
    const staticResult = observed?.staticResult ?? await repository.evaluate?.(model, system, inventoryFiles) ?? { findings: [] };
    const staticFailures = (staticResult.findings ?? []).filter((finding) => finding.enabled !== false && !finding.excepted &&
      (!finding.severity || finding.severity === "error") && (finding.passed === false || finding.status === "violation"));
    const staticFailure = staticResult.status === "failed" || staticFailures.length > 0;
    const isVitestPolicyFinding = (finding: {ruleId: string}) => (EXECUTION_RULE_IDS as readonly string[]).includes(finding.ruleId);
    const nonPolicyViolation = findings.some((finding) => !isVitestPolicyFinding(finding) && finding.status === "violation");
    const passed = gateResult.passed && vitestExecutionPolicy.passed && !failedCoverage && !failedRequirements && !staticFailure && !nonPolicyViolation;
    const ruleFailure = staticFailure || nonPolicyViolation || vitestExecutionPolicy.status === "failed";
    const suiteFailure = policySuites.some((entry) => entry.status === "failed");
    const status = gateResult.status === "configuration-error" || gateResult.status === "execution-error" ? gateResult.status
      : vitestExecutionPolicy.status === "execution-error" ? "execution-error"
        : gateResult.status === "partial" ? "partial" : passed ? "passed"
          : ruleFailure || suiteFailure ? "failed" : vitestExecutionPolicy.status === "stale" ? "stale" : "insufficient";
    return { apiVersion: "monoatlas.test-gate/v1", ...gateResult, status, passed, suites: policySuites,
      findings: [...findings, ...staticFailures], coverage, requirements,
      vitestExecutionPolicy,
      runs: selectedRuns.map((run) => {
        const expected = expectedFingerprints[`${run.scope?.suiteId}:${run.scope?.variantId}`];
        const value = run.fingerprint?.sha256 ?? run.fingerprint?.value;
        if (!expected || !value || value === expected.value || !run.fingerprint?.inputs ||
            (run.trust?.status !== "local" && run.trust?.status !== "verified-ci")) return run;
        return { ...run, verificationInputChanges: diffTestingInputs({ ...run.fingerprint, value }, expected) };
      }),
      freshness: { status: gateResult.suites.some((entry) => entry.reasons.includes("stale-fingerprint") || entry.reasons.includes("inputs-changed-during-run")) ? "stale"
        : selectedRuns.length > 0 && gateResult.suites.every((entry) => !entry.reasons.some((reason) => /missing-execution|missing-fingerprint|missing-shard/.test(reason))) ? "current" : "unknown" },
      provenance: { trust: selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "local") ? "local"
        : selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "verified-ci") ? "verified-ci" : "mixed-or-untrusted" },
      static: staticResult, limitations: [...(gateResult.limitations ?? []), ...coverage.flatMap((entry) => entry.limitations ?? []), ...requirements.limitations, ...(requirements.status === "not-declared" ? ["behavior-requirements-not-declared"] : [])],
      exitCode: exitCodeFor(status) };
  }

  return verifyPrepared;
}

/** Compose read-only inspection and explicit discovery/run/verify ports. No operation executes during construction. */
export function createTestingUseCases(dependencies: TestingDependencies): TestingUseCases {
  const { repository, runner, evidenceStore, verifyImported, readBudgetInputs } = dependencies;
  const session = createTestingSession(dependencies);
  const { context, fingerprint, variantFor, inventory, normalizeRun, newRunGroupId, requestKey, gateRequests, checkpoint,
    sameGeneration, checkSignal, generationChanges, staleResult, prepare, runPrepared } = session;
  const verifyPrepared = createGateVerifier(dependencies, session);
  return {
    async inspect({ root, config, filename, signal }: UseCaseInput) {
      const { model, system } = await context({ root, config });
      const prepared = repository.prepare ? await repository.prepare(model, system, undefined, { signal }) : null;
      const files = prepared?.files ?? await inventory(root, system);
      const discovery = { level: "files", expectedFiles: files.filter((file) => file.role === "test").map((file) => file.path), selectedFiles: [], cases: [] };
      const staticResult = prepared?.staticResult ?? await repository.evaluate?.(model, system, files) ?? { findings: [] };
      const selectedPath = filename === undefined ? undefined : repositoryRelativePath(filename, root);
      if (selectedPath === null) throw new TypeError("Inspect a path inside the repository.");
      const file = selectedPath ? files.find((entry) => entry.path === selectedPath) : null;
      const activeRules = enabledPolicyRuleIds(system, config);
      const suites = system.suites.filter((suite) => !selectedPath || matchesTestingSuiteFile(suite, selectedPath));
      const requests = suites.filter((suite) => activeRules[suite.id]?.length).flatMap((suite) => suite.variants.map((variant) => ({ suite, variant })));
      const expectedFingerprints = requests.length ? (await checkpoint(root, system, requests)).fingerprints : {};
      const storedRuns = requests.length ? await evidenceStore?.read(root) ?? [] : [];
      const selectedRuns = requests.flatMap((request) => latestTestRunGroup(storedRuns, request.suite.id,
        request.variant.id, expectedFingerprints[requestKey(request)]));
      const vitestExecutionPolicy = withPolicyControls(evaluateVitestExecutionPolicy({ system, runs: selectedRuns, expectedFingerprints,
        enabledRuleIds: activeRules, targets: requests.map(({ suite, variant }) => ({ suiteId: suite.id, variantId: variant.id })) }), system, config);
      const suitePlans = describeTestSuites({ system, suites, selectedPath, runs: selectedRuns, findings: vitestExecutionPolicy.findings,
        capabilities: staticResult.capabilitiesBySuite, inputs: suites.some((suite) => suite.executionPolicy) ? readBudgetInputs?.() : undefined });
      const executionProfiles = selectedRuns.flatMap((run) => (run.executionProfiles ?? (run.executionProfile ? [run.executionProfile] : [])));
      checkSignal(signal);
      const status = staticResult.status === "failed" ? "failed" : vitestExecutionPolicy.status === "execution-error" ? "execution-error"
        : vitestExecutionPolicy.status === "failed" ? "failed" : vitestExecutionPolicy.status === "stale" ? "stale"
          : vitestExecutionPolicy.status === "insufficient" ? "insufficient" : "observed";
      return { apiVersion: "monoatlas.testing-inspection/v1", status, files, suitePlans, ...(selectedPath ? { selectedPath, file, matchCount: suites.length } : {}),
        static: staticResult, discovery, vitestPolicy: resolveVitestPolicy(system), vitestExecutionPolicy,
        executionProfiles, findings: vitestExecutionPolicy.findings,
        exitCode: staticResult.status === "failed" ? 1 : exitCodeFor(status) };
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
        const result = await runner.discoverTestSuite({ root, system, suite, variant: shardVariant, executionPolicy: suite.executionPolicy, signal, expectedFingerprint: expected });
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
      const policyReports = results.flatMap((entry) => "vitestExecutionPolicy" in entry && entry.vitestExecutionPolicy ? [entry.vitestExecutionPolicy] : []);
      const policyStatus = policyReports.some((entry) => entry.status === "execution-error") ? "execution-error"
        : policyReports.some((entry) => entry.status === "failed") ? "failed"
          : policyReports.some((entry) => entry.status === "stale") ? "stale"
            : policyReports.some((entry) => entry.status === "insufficient") ? "insufficient"
              : policyReports.some((entry) => entry.status === "warning") ? "warning"
                : policyReports.length && policyReports.every((entry) => entry.status === "not-applicable") ? "not-applicable" : "passed";
      const vitestExecutionPolicy = { status: policyStatus, passed: policyReports.every((entry) => entry.passed),
        policy: policyReports.find((entry) => entry.policy)?.policy ?? null,
        findings: policyReports.flatMap((entry) => entry.findings), limitations: [...new Set(policyReports.flatMap((entry) => entry.limitations))] };
      return { apiVersion: "monoatlas.test-gate/v1", status: exitCode === 0 ? "passed" : exitCode === 1 ? "failed" : exitCode === 2 ? "execution-error" : stale ? "stale" : "insufficient",
        passed: exitCode === 0, exitCode, results, runs: results.flatMap((entry) => "runs" in entry ? entry.runs : []),
        ...(stale?.inputChanges ? { inputChanges: stale.inputChanges } : {}),
        suites: results.flatMap((entry) => "suites" in entry ? entry.suites : []), vitestExecutionPolicy,
        findings: vitestExecutionPolicy.findings, session: prepared.statistics };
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
        const coverageComplete = initial.coverage.every((entry) => entry.suiteId !== suite.id || entry.variantId !== variant.id || entry.passed);
        if (!input.force && previous?.passed && capabilitiesObserved && coverageComplete) {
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
    async importEvidence({ root, config, evidence, source = "user-import" }: UseCaseInput) {
      if (!evidenceStore?.save || !isReceipt(evidence)) return { status: "configuration-error", exitCode: 2 };
      const { system } = await context({ root, config });
      const verified = typeof verifyImported === "function" && await verifyImported(evidence, { source });
      const { provenance, trust, ...observations } = evidence;
      void provenance;
      void trust;
      const imported = { ...observations,
        trust: { status: verified ? "verified-ci" : "untrusted", source } };
      const path = await evidenceStore.save(root, imported, { origin: verified ? "verified-import" : "import", verified: Boolean(verified) });
      const suiteId = typeof imported.suiteId === "string" ? imported.suiteId : typeof imported.scope?.suiteId === "string" ? imported.scope.suiteId : undefined;
      const variantId = typeof imported.variantId === "string" ? imported.variantId : typeof imported.scope?.variantId === "string" ? imported.scope.variantId : undefined;
      const suite = findSuite(system, suiteId);
      const variant = variantFor(suite, variantId);
      const requests = suite && variant ? [{ suite, variant }] : [];
      const expectedFingerprints = requests.length ? (await checkpoint(root, system, requests)).fingerprints : {};
      const vitestExecutionPolicy = withPolicyControls(evaluateVitestExecutionPolicy({ system, runs: [imported], expectedFingerprints,
        enabledRuleIds: enabledPolicyRuleIds(system, config),
        ...(suiteId && variantId ? { targets: [{ suiteId, variantId }] } : { targets: [] }) }), system, config);
      const status = !verified ? "untrusted" : vitestExecutionPolicy.status === "failed" || vitestExecutionPolicy.status === "insufficient" ||
        vitestExecutionPolicy.status === "stale" || vitestExecutionPolicy.status === "execution-error" ? vitestExecutionPolicy.status : "verified-ci";
      const exitCode = !verified ? 3 : vitestExecutionPolicy.status === "execution-error" ? 2 : vitestExecutionPolicy.status === "failed" ? 1
        : vitestExecutionPolicy.status === "stale" || vitestExecutionPolicy.status === "insufficient" ? 3 : 0;
      return { apiVersion: "monoatlas.test-import/v1", status, trust: imported.trust, evidencePath: path,
        vitestExecutionPolicy, findings: vitestExecutionPolicy.findings, exitCode };
    },
  };
}
