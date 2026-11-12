import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";

import { createTestingUseCases } from "#src/application/testing/use-cases.js";
import { testingOperations } from "#src/application/testing/operations.js";
import { projectTestingEvidenceFindings } from "#src/application/testing/finding-controls.js";
import { resolveTestingSystem, getTestingSystemProjection } from "#src/domain/architecture/testing-system.js";
import { matchesPathGlob } from "#src/domain/configuration/path-glob.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/resolve-config.js";
import { loadConfig } from "#src/infrastructure/configuration/load-config.js";
import { collectTestingInventory } from "#src/infrastructure/repository/testing-system-inventory.js";
import { runWorkspaceTestingAnalysis } from "#src/composition/workspace-testing-analysis.js";
import { fingerprintTestInputs } from "#src/infrastructure/testing-evidence/fingerprint.js";
import { createFileTestEvidenceStore } from "#src/infrastructure/testing-evidence/store.js";
import { discoverTestSuite, runTestSuite } from "#src/infrastructure/testing/index.js";
import { discoverWorkspaceInventory } from "#src/infrastructure/repository/workspace-inventory.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { discoverWorkspaceProjects } from "#src/infrastructure/typescript/workspace-projects.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";

function compose(options) {
  const root = path.resolve(options.root ?? process.cwd());
  const config = options.config?.model ? options.config
    : options.config ? resolveRepositoryConfig(options.config, root) : loadConfig(root);
  const system = resolveTestingSystem(config.model, config.testingSystem);
  const directory = options.evidenceDirectory ?? path.join(os.tmpdir(), "repoatlas-test-evidence",
    createHash("sha256").update(root).digest("hex"));
  const evidenceStore = createFileTestEvidenceStore({ directory });
  const withInventory = (args) => {
    const inventory = collectTestingInventory({ root, owners: system.owners, suites: system.suites,
      ignorePatterns: config.tooling?.ignores ?? [] });
    const matches = (filename) => args.suite.files.include.some((pattern) => matchesPathGlob(filename, pattern)) &&
      !args.suite.files.exclude.some((pattern) => matchesPathGlob(filename, pattern));
    const owner = system.owners.find((entry) => entry.owner === args.suite.owner);
    return { ...args, suite: { ...args.suite,
      expectedFiles: inventory.files.filter((file) => file.executable && matches(file.path)).map((file) => file.path),
      fingerprintRoots: owner ? [...owner.sourceRoots, owner.testRoot] : [],
    } };
  };
  const cases = createTestingUseCases({
    createRunGroupId: randomUUID,
    verifyImported: options.verifyImported,
    resolveSystem: () => ({ testingSystem: system, config, root }),
    repository: {
      inventory: (repositoryRoot, resolved) => collectTestingInventory({ root: repositoryRoot, owners: resolved.owners,
        suites: resolved.suites, ignorePatterns: config.tooling?.ignores ?? [] }).files,
      fingerprint: (repositoryRoot, resolved, suite, variant) => fingerprintTestInputs({ root: repositoryRoot, system: resolved, suite, variant,
        fingerprintSecretValue: evidenceStore.fingerprintSecretValue }),
      evaluate: async () => {
        const inventory = discoverWorkspaceInventory({ root, config });
        const projects = discoverWorkspaceProjects({ root, config, inventory });
        const graph = observeWorkspaceImports({ root, config, inventory, projects: projects.projects, projectErrors: projects.errors,
          resolverContext: createResolverContext() });
        const checked = await runWorkspaceTestingAnalysis({ root, config, inventory, graph, standalone: true });
        const qualityRules = new Set(["VITEST-001", "VITEST-003", "VITEST-005", "VITEST-016", "VITEST-018", "VITEST-019", "TEST-035", "TEST-036"]);
        const capabilitiesBySuite = Object.fromEntries(system.suites.map((suite) => {
          const files = checked.inventory.files.filter((file) => file.executable &&
            suite.files.include.some((pattern) => matchesPathGlob(file.path, pattern)) &&
            !suite.files.exclude.some((pattern) => matchesPathGlob(file.path, pattern)));
          const js = files.length > 0 && files.every((file) => ["javascript", "typescript"].includes(file.language));
          const graphComplete = js && inventory.issues.length === 0 && projects.errors.length === 0 &&
            graph.errors.length === 0 && files.every((file) => inventory.files.some((entry) => entry.path === file.path)) &&
            !(graph.unknown ?? []).some((entry) => files.some((file) => file.path === (entry.path ?? entry.from)));
          const qualityComplete = js && files.every((file) => (checked.records ?? []).some((record) =>
            qualityRules.has(record.ruleId) && record.status === "completed" && record.scope?.paths?.includes(file.path))) &&
            !(checked.unknown ?? []).some((entry) => files.some((file) => file.path === entry.path) && entry.ruleIds?.some((id) => qualityRules.has(id)));
          const state = (observed, source) => ({ status: observed ? "observed" : "unavailable", source });
          return [suite.id, { inventory: state(files.length > 0 && checked.inventory.issues.length === 0, "repository test inventory"),
            imports: state(graphComplete, "workspace import graph"), quality: state(qualityComplete, "runner-specific static checker") }];
        }));
        return { status: checked.diagnostics.some((item) => item.severity === "error") ? "failed" : "observed",
          findings: checked.findings ?? [], diagnostics: checked.diagnostics, unknown: checked.unknown, records: checked.records,
          capabilities: checked.capabilities, capabilitiesBySuite, observedParticipants: checked.observedParticipants,
          limitations: checked.limitations ?? [], execution: { status: "not-run" } };
      },
    },
    runner: {
      discoverTestSuite: (args) => discoverTestSuite(withInventory(args)),
      runTestSuite: (args) => runTestSuite(withInventory(args)),
    },
    evidenceStore,
  });
  return { cases, root, config, system };
}

function projection(result, system, config) {
  const controlled = projectTestingEvidenceFindings({ findings: result.findings, system,
    rules: config.tooling.rules, applications: config.model.applications });
  return { ...result, findings: controlled.findings,
    diagnostics: [...(result.diagnostics ?? []), ...controlled.diagnostics],
    system, architecture: getTestingSystemProjection(system, config.tooling.rules), suites: (result.suites ?? system.suites).map((entry) => {
    const suite = system.suites.find((candidate) => candidate.id === (entry.suiteId ?? entry.id));
    return { ...suite, ...entry, runner: typeof entry.runner === "string" ? entry.runner : suite?.runner,
      level: suite?.kind, expectedLocation: system.owners.find((owner) => owner.owner === suite?.owner)?.testRoot };
  }) };
}

async function execute(operation, options = {}) {
  try {
    const operationDescriptor = testingOperations.find((entry) => entry.operation === operation);
    if (!operationDescriptor) throw new TypeError(`Unsupported test evidence operation "${operation}".`);
    const useCase = operationDescriptor.useCase;
    const { cases, root, config, system } = compose(options);
    const input = { ...options, root, config, suiteId: options.suite ?? options.suiteId,
      variantId: options.variant ?? options.variantId, gateId: options.gate ?? options.gateId,
      ...(options.evidence?.runs ? { evidence: options.evidence.runs } : {}) };
    if (useCase === "inspect" || useCase === "importEvidence") return projection(await cases[useCase](input), system, config);
    if (useCase === "verify") {
      if (input.evidence && !Array.isArray(input.evidence)) input.evidence = [input.evidence];
      const gateId = input.gateId ?? (system.gates.length === 1 ? system.gates[0].id : null);
      if (!gateId) throw new TypeError("Select an explicitly declared test gate.");
      return projection(await cases.verify({ ...input, gateId }), system, config);
    }
    const suite = system.suites.find((entry) => entry.id === input.suiteId);
    if (!suite) throw new TypeError("Select an explicitly declared test suite.");
    const variants = input.variantId ? suite.variants.filter((entry) => entry.id === input.variantId)
      : suite.variants.filter((entry) => entry.required);
    if (!variants.length) throw new TypeError("Select an applicable declared suite variant.");
    const results = [];
    for (const variant of variants) results.push(await cases[useCase]({ ...input, variantId: variant.id }));
    if (results.length === 1) return projection(results[0], system, config);
    const exitCode = results.some((entry) => entry.exitCode === 2) ? 2
      : results.some((entry) => entry.exitCode === 1) ? 1 : results.some((entry) => entry.exitCode !== 0) ? 3 : 0;
    return projection({ apiVersion: useCase === "discover" ? "repoatlas.test-discovery/v1" : "repoatlas.test-gate/v1",
      status: exitCode === 0 ? useCase === "discover" ? "observed" : "passed" : exitCode === 2 ? "execution-error" : "insufficient",
      passed: useCase === "run" && exitCode === 0, exitCode, results, runs: results.flatMap((entry) => entry.runs ?? []),
      suites: results.flatMap((entry) => entry.suites ?? []), findings: results.flatMap((entry) => entry.findings ?? []),
      limitations: results.flatMap((entry) => entry.limitations ?? []) }, system, config);
  } catch (error) {
    return { apiVersion: "repoatlas.test-operation/v1", status: "configuration-error", passed: false, exitCode: 2,
      errors: [{ stage: "testing", code: error.code ?? "TEST_OPERATION_ERROR", message: error.message }] };
  }
}

export const inspectTestingSystem = (options) => execute("inspect", options);
export const discoverTestingSystem = (options) => execute("discover", options);
export const runTestingSystem = (options) => execute("run", options);
export const verifyTestingEvidence = (options) => execute("verify", options);
export const importTestingEvidence = (options) => execute("importEvidence", options);
