import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

import { discoverWorkspaceProjects } from "#src/features/analysis/projects.js";
import { resolveTestingSystem, getTestingSystemProjection, managedVitestSuiteIds, matchesTestingSuiteFile, resolveVitestPolicy } from "#src/features/architecture/index.js";
import type { TestingSystemModel } from "#src/features/architecture/index.js";
import { resolveRepositoryConfig } from "#src/features/configuration/index.js";
import { loadConfig } from "#src/features/configuration/node.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { collectTestingInventory } from "#src/features/repository/typescript.js";
import { discoverWorkspaceInventory, observeWorkspaceImports } from "#src/features/repository/workspace.js";
import { projectTestingEvidenceFindings } from "#src/features/testing/application/finding-controls.js";
import type { EvidenceFinding } from "#src/features/testing/application/finding-controls.types.js";
import { testingOperations } from "#src/features/testing/application/ports/in/operations-port.js";
import type { InventoryFile, TestInvocation, TestSuiteRunnerPort } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import { createTestingUseCases } from "#src/features/testing/application/use-cases.js";
import type { TestingOperationOptions, TestingOperationReport } from "#src/features/testing/composition/node-public-contract.types.js";
import { runWorkspaceTestingAnalysis } from "#src/features/testing/composition/workspace-testing-analysis.js";
import { discoverTestSuite, runTestSuite } from "#src/features/testing/infrastructure/adapters/out/runner/runner-adapter.js";
import { fingerprintTestInputs, fingerprintTestInputsCheckpoint } from "#src/features/testing/infrastructure/evidence/fingerprint.js";
import { createTestingMeasurement } from "#src/features/testing/infrastructure/evidence/measurement.js";
import { createFileTestEvidenceStore } from "#src/features/testing/infrastructure/evidence/store.js";
import { readHostTestBudgetInputs } from "#src/features/testing/infrastructure/runner/host-test-budget-inputs.js";


type Measurement = ReturnType<typeof createTestingMeasurement>;
type Imports = Parameters<typeof observeWorkspaceImports>[0];
type Config = ReturnType<typeof loadConfig>;
type WorkspaceConfig = Config & Parameters<typeof discoverWorkspaceInventory>[0]["config"] & Imports["config"];
type Options = Omit<TestingOperationOptions, "config"> & { config?: TestingOperationOptions["config"] | Config; gateId?: string; suiteId?: string; variantId?: string };
type Operation = typeof testingOperations[number]["operation"];

async function compose(options: Options, measurement: Measurement) {
  const measure: Measurement["measure"] = (phase, operation, metadata) => measurement.measure(phase, async () => {
    if (options.signal?.aborted) throw Object.assign(new Error("Test operation cancelled."), { code: "ABORT_ERR" });
    return operation();
  }, metadata);
  const root = path.resolve(options.root ?? process.cwd());
  const { config, system } = await measure("config", () => {
    const config = (options.config && "model" in options.config ? options.config
      : options.config ? resolveRepositoryConfig(options.config, root) : loadConfig(root)) as WorkspaceConfig;
    if (!config.testingSystem) throw new TypeError("The repository has no testingSystem declaration.");
    return { config, system: resolveTestingSystem(config.model, config.testingSystem) };
  });
  const directory = options.evidenceDirectory ?? path.join(os.tmpdir(), "monoatlas-test-evidence",
    createHash("sha256").update(root).digest("hex"));
  const evidenceStore = createFileTestEvidenceStore({ directory });
  const managedVitest = new Set(managedVitestSuiteIds(system));
  const repositorySelection = (repositoryRoot: string) => observeRepositorySelection(repositoryRoot, {
    respectGitignore: config.tooling?.respectGitignore,
  });
  const withInventory = (args: TestInvocation) => {
    const files = args.inventory ?? collectTestingInventory({ root, owners: system.owners, suites: system.suites,
      ignorePatterns: config.tooling?.ignores ?? [], selection: repositorySelection(root) }).files;
    const owner = system.owners.find((entry) => entry.owner === args.suite.owner);
    return { ...args, vitestPolicy: managedVitest.has(args.suite.id) ? resolveVitestPolicy(system) : null, suite: { ...args.suite,
      expectedFiles: files.filter((file) => file.executable && matchesTestingSuiteFile(args.suite, file.path)).map((file) => file.path),
      fingerprintRoots: owner ? [...owner.sourceRoots, owner.testRoot] : [],
      respectGitignore: config.tooling?.respectGitignore,
    } };
  };
  const prepareRepository = async (_model: unknown, _system: TestingSystemModel, _files?: readonly InventoryFile[], { signal }: {signal?: AbortSignal} = {}) => {
    const inventory = await measure("workspace-inventory", () => discoverWorkspaceInventory({ root, config }));
    const projects = await measure("projects", () => discoverWorkspaceProjects({ root, config, inventory }));
    const graph = await measure("graph", () => observeWorkspaceImports({ root, config, inventory, projects: projects.projects, projectErrors: projects.errors,
      resolverContext: createResolverContext() }));
    const checked = await runWorkspaceTestingAnalysis({ root, config, inventory, graph, standalone: true, signal, measure });
    const observedInventory = checked.inventory;
    if (!observedInventory) throw new TypeError("Testing system inventory is unavailable.");
    const inventoryIssues = observedInventory.issues.map(({ code, path, source, role, message }) => ({ code, path, source, role, message }));
    const qualityRules = new Set(["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-016", "VITEST-018", "VITEST-019", "TEST-035", "TEST-036"]);
    const qualityFiles = new Set(checked.records.filter((record) =>
      record.executor.provider !== "oxlint" && record.status === "completed" && qualityRules.has(record.ruleId ?? ""))
      .flatMap((record) => record.scope?.paths ?? []));
    // The Vitest adapter confirms an owner only after all selected JS and native batches have succeeded.
    const observedVitest = new Set(checked.capabilities.vitestQuality?.owners
      .filter(({ status }) => status === "observed").flatMap(({ files }) => files));
    const capabilitiesBySuite = Object.fromEntries(system.suites.map((suite) => {
      const files = observedInventory.files.filter((file) => file.executable && matchesTestingSuiteFile(suite, file.path));
      const js = files.length > 0 && files.every((file) => ["javascript", "typescript"].includes(file.language ?? ""));
      const graphComplete = js && inventory.issues.length === 0 && projects.errors.length === 0 &&
        graph.errors.length === 0 && files.every((file) => inventory.files.some((entry) => entry.path === file.path)) &&
        !(graph.unknown ?? []).some((entry) => files.some((file) => file.path === ("path" in entry ? entry.path : "from" in entry ? entry.from : undefined)));
      const requireNative = managedVitest.has(suite.id) && resolveVitestPolicy(system) !== null;
      const qualityComplete = js && files.every((file) => qualityFiles.has(file.path) && (!requireNative || observedVitest.has(file.path))) &&
        !(checked.unknown ?? []).some((entry) => files.some((file) => file.path === entry.path) && entry.ruleIds?.some((id) => qualityRules.has(id)));
      const state = (observed: boolean, source: string) => ({ status: observed ? "observed" : "unavailable", source });
      const inventoryReasons = files.length > 0 ? inventoryIssues : [...inventoryIssues, { code: "no-executable-suite-files" }];
      return [suite.id, { inventory: { ...state(inventoryReasons.length === 0, "repository test inventory"),
        ...(inventoryReasons.length > 0 ? { reasons: inventoryReasons } : {}) },
        imports: state(graphComplete, "workspace import graph"), quality: state(qualityComplete, "runner-specific static checker") }];
    }));
    return { files: observedInventory.files, staticResult: { status: checked.diagnostics.some((item) => item.severity === "error") ? "failed" : "observed",
      findings: checked.findings ?? [], diagnostics: checked.diagnostics, unknown: checked.unknown, records: checked.records,
      capabilities: checked.capabilities, capabilitiesBySuite, observedParticipants: checked.observedParticipants,
      limitations: checked.limitations ?? [], execution: { status: "not-run" } } };
  };
  const fingerprintCounters: Record<string, number> = {};
  const measuredFingerprint = <T>(operation: (record: (event: Record<string, unknown>) => void) => Promise<T>, metadata = {}) => measure("fingerprint", async () => {
    let latest = {};
    try { return await operation((event) => { latest = event; }); }
    finally {
      for (const [name, value] of Object.entries(latest)) if (typeof value === "number" && name !== "generation") {
        fingerprintCounters[name] = (fingerprintCounters[name] ?? 0) + value;
        measurement.record(`fingerprint.${name}`, fingerprintCounters[name]);
      }
    }
  }, metadata);
  const runner: TestSuiteRunnerPort = {
    discoverTestSuite: (args) => measure("discovery", () => discoverTestSuite({ ...withInventory(args), measure }),
      { suiteId: args.suite.id, variantId: args.variant.id, shard: args.variant.shard }),
    runTestSuite: (args) => measure("runner", () => runTestSuite({ ...withInventory(args), measure }),
      { suiteId: args.suite.id, variantId: args.variant.id, shard: args.variant.shard }),
  };
  const cases = createTestingUseCases({
    createRunGroupId: randomUUID,
    readBudgetInputs: readHostTestBudgetInputs,
    verifyImported: options.verifyImported,
    resolveSystem: () => ({ testingSystem: system, config, root }),
    repository: {
      inventory: (repositoryRoot, resolved) => collectTestingInventory({ root: repositoryRoot, owners: resolved.owners,
        suites: resolved.suites, ignorePatterns: config.tooling?.ignores ?? [], selection: repositorySelection(repositoryRoot) }).files,
      fingerprint: (repositoryRoot, resolved, suite, variant) => measuredFingerprint((onMeasurement) => fingerprintTestInputs({ root: repositoryRoot, system: resolved, suite, variant,
        respectGitignore: config.tooling?.respectGitignore, fingerprintSecretValue: evidenceStore.fingerprintSecretValue, onMeasurement }), { suiteId: suite.id, variantId: variant.id }),
      prepare: prepareRepository,
      evaluate: async (...args) => (await prepareRepository(...args)).staticResult,
      checkpoint: (repositoryRoot, resolved, requests, selectedRequests) => measuredFingerprint((onMeasurement) => fingerprintTestInputsCheckpoint({ root: repositoryRoot, system: resolved, requests, selectedRequests,
        respectGitignore: config.tooling?.respectGitignore, fingerprintSecretValue: evidenceStore.fingerprintSecretValue, onMeasurement })),
    },
    runner,
    evidenceStore: { ...evidenceStore,
      save: (repositoryRoot, receipt, provenance) => measure("evidence-save", () => evidenceStore.save(repositoryRoot, receipt, provenance), receipt.scope),
      read: (repositoryRoot) => measure("evidence-read", () => evidenceStore.read(repositoryRoot)) },
  });
  return { cases, root, config, system };
}

type OperationResult = {
  status: string;
  apiVersion?: string;
  exitCode: number;
  findings?: readonly EvidenceFinding[];
  suites?: readonly {suiteId?: string; id?: string; runner?: string}[];
  diagnostics?: readonly unknown[];
  [key: string]: unknown;
};
function projection(result: OperationResult, system: TestingSystemModel, config: Config) {
  const controlled = projectTestingEvidenceFindings({ findings: result.findings, system,
    rules: config.tooling.rules, applications: config.model.applications });
  const byOwner = Object.fromEntries(config.model.applications.map(({ id, rules }) => ["application:" + id, rules]));
  const architecture = getTestingSystemProjection(system, config.tooling.rules as Parameters<typeof getTestingSystemProjection>[1],
    byOwner as Parameters<typeof getTestingSystemProjection>[2]);
  return { ...result, findings: controlled.findings,
    diagnostics: [...(result.diagnostics ?? []), ...controlled.diagnostics],
    system, architecture, suites: (result.suites ?? system.suites).map((entry) => {
    const suite = system.suites.find((candidate) => candidate.id === (("suiteId" in entry && entry.suiteId) || entry.id));
    return { ...suite, ...entry, runner: typeof entry.runner === "string" ? entry.runner : suite?.runner,
      level: suite?.kind, expectedLocation: system.owners.find((owner) => owner.owner === suite?.owner)?.testRoot };
  }) };
}

async function execute(operation: Operation, options: Options = {}): Promise<TestingOperationReport> {
  const measurement = createTestingMeasurement({ onProgress: options.onProgress });
  try {
    let result = await dispatch(operation, { ...options, onProgress: (event) => measurement.progress({ ...event, status: "started" }) }, measurement);
    const performance = await measurement.finish();
    if (options.signal?.aborted) result = { apiVersion: "monoatlas.test-operation/v1", status: "execution-error", passed: false, exitCode: 2,
      errors: [{ stage: "testing", code: "ABORT_ERR", message: "Test operation cancelled." }] };
    const { exitCode } = result;
    if (exitCode !== 0 && exitCode !== 1 && exitCode !== 2 && exitCode !== 3) throw new TypeError("Invalid testing exit code.");
    return { ...result, apiVersion: result.apiVersion ?? "monoatlas.test-operation/v1", exitCode, performance };
  } finally {
    measurement.dispose();
  }
}

async function dispatch(operation: Operation, options: Options, measurement: Measurement): Promise<OperationResult> {
  try {
    const operationDescriptor = testingOperations.find((entry) => entry.operation === operation);
    if (!operationDescriptor) throw new TypeError(`Unsupported test evidence operation "${operation}".`);
    const useCase = operationDescriptor.useCase;
    const { cases, root, config, system } = await compose(options, measurement);
    const input = { ...options, root, config, suiteId: options.suite ?? options.suiteId,
      variantId: options.variant ?? options.variantId, gateId: options.gate ?? options.gateId,
      ...(options.evidence && typeof options.evidence === "object" && "runs" in options.evidence && options.evidence.runs ? { evidence: options.evidence.runs } : {}) };
    if (useCase === "inspect" || useCase === "importEvidence") return projection(await cases[useCase](input), system, config);
    if (useCase === "verify") {
      if (input.evidence && !Array.isArray(input.evidence)) input.evidence = [input.evidence];
      const gateId = input.gateId ?? (system.gates.length === 1 ? system.gates[0].id : null);
      if (!gateId) throw new TypeError("Select an explicitly declared test gate.");
      return projection(await cases.verify({ ...input, gateId }), system, config);
    }
    if (useCase === "run") {
      if (input.gateId && input.suiteId) throw new TypeError("Select either a test gate or a suite.");
      if (input.gateId) {
        if (input.variantId) throw new TypeError("A gate run selects its declared variants.");
        return projection(await cases.runGate(input), system, config);
      }
      if (input.force) throw new TypeError("Force execution requires an explicitly selected test gate.");
      return projection(await cases.run(input), system, config);
    }
    const suite = system.suites.find((entry) => entry.id === input.suiteId);
    if (!suite) throw new TypeError("Select an explicitly declared test suite.");
    const variants = input.variantId ? suite.variants.filter((entry) => entry.id === input.variantId)
      : suite.variants.filter((entry) => entry.required);
    if (!variants.length) throw new TypeError("Select an applicable declared suite variant.");
    const results: (OperationResult & {runs?: readonly unknown[]; limitations?: readonly unknown[]})[] = [];
    for (const variant of variants) results.push(await cases[useCase]({ ...input, variantId: variant.id }));
    if (results.length === 1) return projection(results[0], system, config);
    const exitCode = results.some((entry) => entry.exitCode === 2) ? 2
      : results.some((entry) => entry.exitCode === 1) ? 1 : results.some((entry) => entry.exitCode !== 0) ? 3 : 0;
    return projection({ apiVersion: useCase === "discover" ? "monoatlas.test-discovery/v1" : "monoatlas.test-gate/v1",
      status: exitCode === 0 ? useCase === "discover" ? "observed" : "passed" : exitCode === 2 ? "execution-error" : "insufficient",
      passed: false, exitCode, results, runs: results.flatMap((entry) => entry.runs ?? []),
      suites: results.flatMap((entry) => entry.suites ?? []), findings: results.flatMap((entry) => entry.findings ?? []),
      limitations: results.flatMap((entry) => entry.limitations ?? []) }, system, config);
  } catch (cause) {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    const code = "code" in error && typeof error.code === "string" ? error.code : "TEST_OPERATION_ERROR";
    return { apiVersion: "monoatlas.test-operation/v1", status: code === "ABORT_ERR" || error.name === "AbortError" ? "execution-error" : "configuration-error", passed: false, exitCode: 2,
      errors: [{ stage: "testing", code, message: error.message }] };
  }
}

export const inspectTestingSystem = (options?: Options): Promise<TestingOperationReport> => execute("inspect", options);
export const discoverTestingSystem = (options?: Options): Promise<TestingOperationReport> => execute("discover", options);
export const runTestingSystem = (options?: Options): Promise<TestingOperationReport> => execute("run", options);
export const verifyTestingEvidence = (options?: Options): Promise<TestingOperationReport> => execute("verify", options);
export const importTestingEvidence = (options?: Options): Promise<TestingOperationReport> => execute("importEvidence", options);
