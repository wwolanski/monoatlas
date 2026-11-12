import { aggregateTestRuns, evaluateBehaviorRequirements, evaluateTestCoverage, evaluateTestDiscovery, evaluateTestExecution, evaluateTestingGate, latestTestRunGroup, mergeTestCoverageReports } from "#src/domain/architecture/test-evidence.js";
import { matchesPathGlob } from "#src/domain/architecture/path-glob.js";

const STATUS_CODE = Object.freeze({ passed: 0, observed: 0, "not-required": 0, failed: 1, "configuration-error": 2, "execution-error": 2, insufficient: 3, stale: 3, partial: 3, "not-declared": 3 });
const exitCodeFor = (status) => STATUS_CODE[status] ?? 3;
const findSuite = (system, id) => system.suites.find((entry) => entry.id === id);
const expectedSuiteFiles = (suite, files) => files.filter((file) => (file.executable || file.role === "test") &&
  suite.files.include.some((pattern) => matchesPathGlob(file.path, pattern)) &&
  !suite.files.exclude.some((pattern) => matchesPathGlob(file.path, pattern))).map(({ path }) => path);
function groupDiscovery(runs, expectedFiles) {
  return { level: runs.some((run) => run.discovery?.level === "unknown") ? "unknown"
    : runs.every((run) => run.discovery?.level === "files") ? "files" : "dynamic",
  expectedFiles, selectedFiles: [...new Set(runs.flatMap((run) => run.discovery?.selectedFiles ?? []))],
  cases: runs.flatMap((run) => run.discovery?.cases ?? []) };
}
function repositoryRelativePath(filename, root) {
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

/** Compose read-only inspection and explicit discovery/run/verify ports. No operation executes during construction. */
export function createTestingUseCases({ resolveSystem, repository, runner, evidenceStore, verifyImported, createRunGroupId }) {
  if (typeof resolveSystem !== "function" || !repository || !runner) throw new TypeError("Testing use cases require system, repository, and runner adapters.");
  let sequence = 0;
  const newRunGroupId = createRunGroupId ?? (() => `local-${Date.now()}-${++sequence}`);
  const context = async ({ root, config }) => {
    const model = await resolveSystem(root, config);
    const system = model?.apiVersion === "repoatlas.testing-system/v1" ? model : model.testingSystem;
    if (!system) throw new TypeError("The repository has no complete testingSystem declaration.");
    return { model, system };
  };
  const fingerprint = (root, system, suite, variant) => repository.fingerprint(root, system, suite, variant);
  const variantFor = (suite, id) => suite?.variants?.find((entry) => entry.id === id);
  const inventory = (root, system) => repository.inventory(root, system);
  const normalizeRun = (run, expected, after, runGroupId, requested, staticCapabilities = {}) => {
    const errors = [...(run.errors ?? [])];
    const normalizeFile = (filename) => {
      const relative = repositoryRelativePath(filename, requested.root);
      if (!relative) errors.push({ code: "invalid-runner-file", phase: "protocol", message: "Runner reported a file outside the repository scope." });
      return relative;
    };
    const normalizeCase = (entry) => ({ ...entry, file: normalizeFile(entry.file) });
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
    if (!run.runId || run.apiVersion !== "repoatlas.test-run/v1") errors.push({ code: "missing-run-identity", phase: "protocol", message: "Runner report is missing its versioned run identity." });
    if (!run.observedFingerprint) errors.push({ code: "missing-observed-fingerprint", phase: "protocol", message: "Runner adapter did not report its own before/after input fingerprint." });
    const inputsUnchanged = expected.value === after.value && run.inputsUnchanged !== false;
    const capabilities = new Map((run.capabilities ?? []).map((entry) => [entry.id, entry]));
    for (const capability of ["inventory", "imports", "quality"]) {
      const observation = staticCapabilities[capability];
      if (!observation || !capabilities.has(capability)) continue;
      const status = observation.status === "observed" && inputsUnchanged && runnerHash === expected.value ? "observed" : "unavailable";
      capabilities.set(capability, { id: capability, status, source: "current-static-analysis",
        ...(status === "unavailable" ? { reason: observation.status === "observed" ? "run-inputs-changed" : observation.reason ?? "static-capability-unavailable" } : {}) });
    }
    return { ...run, discovery,
      ...(Array.isArray(run.attempts) ? { attempts: run.attempts.map(normalizeCase) } : {}),
      ...(Array.isArray(run.cases) ? { cases: run.cases.map(normalizeCase) } : {}),
      runGroupId, runnerFingerprint: run.fingerprint, fingerprint: expected, capabilities: [...capabilities.values()],
      inputsUnchanged, errors, trust: { status: "local", source: "repoatlas-runner" } };
  };

  return {
    async inspect({ root, config, filename }) {
      const { model, system } = await context({ root, config });
      const files = await inventory(root, system);
      const discovery = { level: "files", expectedFiles: files.filter((file) => file.role === "test").map((file) => file.path), selectedFiles: [], cases: [] };
      const staticResult = await repository.evaluate?.(model, system, files) ?? { findings: [] };
      const file = filename ? files.find((entry) => entry.path === filename) : null;
      const status = staticResult.status === "failed" ? "failed" : "observed";
      return { apiVersion: "repoatlas.testing-inspection/v1", status, files, ...(file ? { file } : {}),
        static: staticResult, discovery, exitCode: exitCodeFor(staticResult.status ?? "observed") };
    },
    async discover({ root, config, suiteId, variantId, signal }) {
      const { system } = await context({ root, config });
      const suite = findSuite(system, suiteId);
      const variant = variantFor(suite, variantId);
      if (!suite || !variant) return { status: "configuration-error", exitCode: 2, errors: ["unknown-suite-or-variant"] };
      const expected = await fingerprint(root, system, suite, variant);
      const results = [];
      for (const shard of variant.shards?.length ? variant.shards : ["default"]) {
        const shardVariant = { ...variant, shard };
        const result = await runner.discoverTestSuite({ root, system, suite, variant: shardVariant, signal, expectedFingerprint: expected });
        const current = await fingerprint(root, system, suite, variant);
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
      return { apiVersion: "repoatlas.test-discovery/v1", suiteId, variantId, runs: results, selectedFiles: [...new Set(discovered)].sort(),
        findings: staticDiscovery.flatMap((entry) => entry.findings),
        status: exitCode === 0 ? "observed" : exitCode === 1 ? "failed" : exitCode === 2 ? "execution-error" : "insufficient", exitCode };
    },
    async run({ root, config, suiteId, variantId, signal }) {
      const { model, system } = await context({ root, config });
      const suite = findSuite(system, suiteId);
      const variant = variantFor(suite, variantId);
      if (!suite || !variant) return { status: "configuration-error", exitCode: 2, errors: ["unknown-suite-or-variant"] };
      const staticFiles = await inventory(root, system);
      const staticResult = await repository.evaluate?.(model, system, staticFiles) ?? {};
      const staticCapabilities = staticResult.capabilitiesBySuite?.[suiteId] ?? {};
      const results = [];
      const runGroupId = newRunGroupId();
      for (const shard of variant.shards?.length ? variant.shards : ["default"]) {
        const shardVariant = { ...variant, shard };
        const before = await fingerprint(root, system, suite, shardVariant);
        const run = await runner.runTestSuite({ root, system, suite, variant: shardVariant, signal, expectedFingerprint: before });
        const after = await fingerprint(root, system, suite, shardVariant);
        const normalized = normalizeRun(run, before, after, runGroupId, { root, suiteId, variantId, shard }, staticCapabilities);
        results.push(normalized);
        await evidenceStore?.save(root, normalized, { origin: "local-execution" });
      }
      const aggregate = aggregateTestRuns(results, suiteId, variantId);
      aggregate.discovery = groupDiscovery(results, expectedSuiteFiles(suite, staticFiles));
      const execution = evaluateTestExecution({ suite, variant, evidence: aggregate, expectedFingerprint: aggregate?.fingerprint, quarantine: system.quarantine });
      return { apiVersion: "repoatlas.test-gate/v1", status: execution.status, passed: execution.passed, suiteId, variantId,
        fingerprint: aggregate?.fingerprint, runs: results, suites: [{ suiteId, variantId, ...execution }], limitations: execution.limitations,
        exitCode: exitCodeFor(execution.status) };
    },
    async verify({ root, config, gateId, evidence, scope = "all" }) {
      const { model, system } = await context({ root, config });
      const gate = system.gates.find((entry) => entry.id === gateId);
      if (!gate) return { apiVersion: "repoatlas.test-gate/v1", status: "configuration-error", passed: false, exitCode: 2, reasons: ["unknown-gate"] };
      const suppliedRuns = evidence === undefined ? null : Array.isArray(evidence) ? evidence : [evidence];
      const storedRuns = suppliedRuns ?? await evidenceStore?.read(root) ?? [];
      const runs = suppliedRuns ? await Promise.all(suppliedRuns.map(async (entry) => {
        const verified = typeof verifyImported === "function" && await verifyImported(entry, { source: "verify-argument" });
        return { ...entry, trust: { status: verified ? "verified-ci" : "untrusted", source: "verify-argument" } };
      })) : storedRuns;
      const expectedFingerprints = {};
      for (const requirement of gate.requiredSuites) {
        const suite = findSuite(system, requirement.suite);
        for (const variantId of requirement.variants) {
          const variant = variantFor(suite, variantId);
          expectedFingerprints[`${requirement.suite}:${variantId}`] = await fingerprint(root, system, suite, variant);
        }
      }
      const gateResult = evaluateTestingGate({ system, gateId, runs, expectedFingerprints, selectedScope: scope });
      const inventoryFiles = await inventory(root, system);
      const selectedRuns = gate.requiredSuites.flatMap(({ suite, variants }) => variants.flatMap((variantId) =>
        latestTestRunGroup(runs, suite, variantId, expectedFingerprints[`${suite}:${variantId}`])));
      const coverage = [];
      for (const requirement of gate.requiredSuites) for (const variantId of requirement.variants) {
        const suite = findSuite(system, requirement.suite);
        if (!suite || suite.coverage?.mode === "none") continue;
        const shardRuns = selectedRuns.filter((run) => run.scope?.suiteId === suite.id && run.scope?.variantId === variantId);
        const reports = shardRuns.map((run) => ({ ...(run.coverage?.data ?? run.coverage), fingerprint: run.fingerprint,
          tool: run.tool, format: run.coverage?.format ?? run.coverage?.data?.format }));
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
        const cases = new Map();
        for (const attempt of run.attempts ?? []) {
          const current = cases.get(attempt.caseId) ?? [];
          current.push(attempt);
          cases.set(attempt.caseId, current);
        }
        return [...cases].map(([caseId, attempts]) => {
          const statuses = attempts.map((attempt) => attempt.status);
          const status = statuses.at(-1);
          const quarantined = system.quarantine.some((entry) => entry.suite === run.scope?.suiteId && entry.variant === run.scope?.variantId &&
            entry.caseId === caseId && Date.parse(entry.expiresAt) > Date.now() && entry.reason && entry.maintainer && entry.issue);
          return { id: caseId, testId: caseId, file: repositoryRelativePath(attempts.at(-1).file, root) ?? caseToFile.get(caseId), status,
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
        return evaluateTestDiscovery({ suite, discovery: groupDiscovery(group, expectedSuiteFiles(suite, inventoryFiles)), modeledFiles }).findings;
      }));
      const skippedCases = selectedRuns.flatMap((run) => (run.attempts ?? []).filter((attempt) => ["skipped", "todo", "expected-failure"].includes(attempt.status))
        .map((attempt) => ({ ruleId: "TEST-031", caseId: attempt.caseId, file: repositoryRelativePath(attempt.file, root), passed: false, status: "violation", observed: attempt.status })));
      const findings = [...discoveryFindings, ...skippedCases,
        ...coverage.flatMap((entry) => entry.findings ?? []), ...(requirements.findings ?? []).map((finding) => ({ ...finding,
          owner: scopedRequirements.find(({ id }) => id === finding.id)?.owner }))];
      const failedCoverage = coverage.some((item) => !item.passed);
      const failedRequirements = (gate.requiredCapabilities ?? []).includes("behavior-requirements") && requirements.status !== "passed" ||
        requirements.requirements.some((requirement) => !requirement.passed || requirement.reviewRequired && !requirement.reviewed);
      const staticResult = await repository.evaluate?.(model, system, inventoryFiles) ?? { findings: [] };
      const staticFailures = (staticResult.findings ?? []).filter((finding) => finding.enabled !== false && !finding.excepted &&
        (!finding.severity || finding.severity === "error") && (finding.passed === false || finding.status === "violation"));
      const staticFailure = staticResult.status === "failed" || staticFailures.length > 0;
      const passed = gateResult.passed && !failedCoverage && !failedRequirements && !staticFailure && !findings.some((finding) => finding.status === "violation");
      const ruleFailure = staticFailure || findings.some((finding) => finding.status === "violation");
      const suiteFailure = gateResult.suites.some((entry) => entry.status === "failed");
      const status = gateResult.status === "configuration-error" || gateResult.status === "execution-error" ? gateResult.status
        : gateResult.status === "partial" ? "partial" : passed ? "passed" : ruleFailure || suiteFailure ? "failed" : "insufficient";
      return { apiVersion: "repoatlas.test-gate/v1", ...gateResult, status, passed, findings: [...findings, ...staticFailures], coverage, requirements,
        runs: selectedRuns,
        freshness: { status: gateResult.suites.some((entry) => entry.reasons.includes("stale-fingerprint") || entry.reasons.includes("inputs-changed-during-run")) ? "stale"
          : selectedRuns.length > 0 && gateResult.suites.every((entry) => !entry.reasons.some((reason) => /missing-execution|missing-fingerprint|missing-shard/.test(reason))) ? "current" : "unknown" },
        provenance: { trust: selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "local") ? "local"
          : selectedRuns.length > 0 && selectedRuns.every((run) => run.trust?.status === "verified-ci") ? "verified-ci" : "mixed-or-untrusted" },
        static: staticResult, limitations: [...(gateResult.limitations ?? []), ...coverage.flatMap((entry) => entry.limitations ?? []), ...requirements.limitations, ...(requirements.status === "not-declared" ? ["behavior-requirements-not-declared"] : [])],
        exitCode: exitCodeFor(status) };
    },
    async importEvidence({ root, evidence, source = "user-import" }) {
      if (!evidenceStore?.save || evidence?.apiVersion !== "repoatlas.test-run/v1") return { status: "configuration-error", exitCode: 2 };
      const verified = typeof verifyImported === "function" && await verifyImported(evidence, { source });
      const imported = { ...Object.fromEntries(Object.entries(evidence).filter(([key]) => !["trust", "provenance"].includes(key))),
        trust: { status: verified ? "verified-ci" : "untrusted", source } };
      const path = await evidenceStore.save(root, imported, { origin: verified ? "verified-import" : "import", verified: Boolean(verified) });
      return { apiVersion: "repoatlas.test-import/v1", status: imported.trust.status, evidencePath: path, exitCode: verified ? 0 : 3 };
    },
  };
}
