import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const RULES = Object.freeze([
  "TEST-028", "TEST-029", "TEST-030", "TEST-031", "TEST-032", "TEST-033", "TEST-034",
]);
const OWNER = "application:storefront";
const TEST_FILE = "apps/storefront/tests/src/features/orders/testing-evidence-matrix.unit.test.js";
const GHOST_FILE = "apps/storefront/tests/ghost.unit.test.js";
const MATRIX_REQUIREMENT_ID = "TEST-EVIDENCE-MATRIX-001";
const EVIDENCE_DIRECTORY = ".repoatlas/config.yaml";

function scenarioHeader(requirementId) {
  return [
    "/*",
    " * @scenario-id testing-evidence-matrix-order-save",
    ` * @targets ${OWNER}`,
    ` * @covers ${requirementId}`,
    " * @scenario A saved order retains its total after reload.",
    " * @flow The order is saved and then loaded again.",
    " * @expect The persisted order total remains 22.",
    " */",
  ].join("\n");
}

function source(requirementId) {
  return `${scenarioHeader(requirementId)}\n\nimport { expect, test } from "vitest";\ntest("persists an order total", () => { expect(22).toBe(22); });\n`;
}

function reportFindings(report, ruleId) {
  const matches = (report.findings ?? []).filter((finding) => finding.ruleId === ruleId);
  assert.ok(matches.length, `expected public ${ruleId} finding`);
  return matches;
}

function reportFinding(report, ruleId) {
  const matches = reportFindings(report, ruleId);
  assert.equal(matches.length, 1, `expected one public ${ruleId} finding, got ${matches.length}`);
  return matches[0];
}

function ruleApplication(report, ruleId) {
  const owner = report.architecture?.owners?.find((entry) => entry.owner === OWNER);
  assert.ok(owner, `inspection did not project ${OWNER}`);
  const application = owner.ruleApplications?.find((entry) => entry.ruleId === ruleId);
  assert.ok(application, `inspection did not project ${ruleId} for ${OWNER}`);
  return application;
}

function configure(config, { ruleControls = {}, coverageThreshold = 100 }) {
  const candidate = structuredClone(config);
  const system = candidate.testingSystem;
  const suite = system.suites.find((entry) => entry.owner === OWNER && entry.kind === "unit");
  assert.ok(suite, `fixture must declare a unit suite for ${OWNER}`);
  suite.coverage = { mode: "enforce", metrics: ["lines"], thresholds: { lines: coverageThreshold }, include: [], exclude: [] };
  const requirement = system.requirements.find((entry) => entry.owner === OWNER);
  assert.ok(requirement, `fixture must declare a behavior requirement for ${OWNER}`);
  system.requirements.push({ ...structuredClone(requirement), id: MATRIX_REQUIREMENT_ID,
    description: "The acceptance matrix test is linked to a current evidence requirement.", critical: false,
    variants: [suite.variants[0].id], review: { required: false, reviewer: null, reviewedAt: null, scope: null } });
  const gate = system.gates.find((entry) => entry.scopeOwners.includes(OWNER));
  assert.ok(gate, `fixture must declare a gate scoped to ${OWNER}`);
  gate.requiredSuites = [{ suite: suite.id, variants: [suite.variants[0].id] }];
  gate.scopeOwners = [OWNER];
  gate.requiredCapabilities = [];
  candidate.tooling.rules ??= {};
  for (const [ruleId, control] of Object.entries(ruleControls)) {
    candidate.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [], ...control };
  }
  return { candidate, suite, variant: suite.variants[0], gate };
}

function assertEvaluatorSemantics(architecture, sources) {
  const evaluateDiscovery = architecture.evaluateTestDiscovery;
  const evaluateCoverage = architecture.evaluateTestCoverage;
  const evaluateRequirements = architecture.evaluateBehaviorRequirements;
  for (const [name, fn] of Object.entries({ evaluateTestDiscovery: evaluateDiscovery,
    evaluateTestCoverage: evaluateCoverage, evaluateBehaviorRequirements: evaluateRequirements })) {
    assert.equal(typeof fn, "function", `installed architecture API must expose ${name}`);
  }

  const testPath = TEST_FILE;
  const fileDiscovery = (overrides = {}) => evaluateDiscovery({
    suite: { id: "matrix-unit" }, modeledFiles: [testPath],
    discovery: { level: "cases", expectedFiles: [testPath], selectedFiles: [testPath],
      cases: [{ id: "case-1", file: testPath, expectedStatus: "active" }], ...overrides },
  }).findings;
  assert.equal(fileDiscovery().find(({ ruleId }) => ruleId === "TEST-028").status, "observed");
  assert.equal(fileDiscovery({ selectedFiles: [] }).find(({ ruleId }) => ruleId === "TEST-028").status, "violation");
  assert.equal(fileDiscovery().find(({ ruleId }) => ruleId === "TEST-029").status, "observed");
  const unmodeledDiscovery = fileDiscovery({ selectedFiles: [testPath, GHOST_FILE] });
  assert.equal(unmodeledDiscovery.find(({ ruleId }) => ruleId === "TEST-028").status, "observed",
    "an unmodeled extra selection must not fail the expected-file discovery obligation");
  assert.equal(unmodeledDiscovery.find(({ ruleId, file }) => ruleId === "TEST-029" && file === GHOST_FILE).status, "violation");
  assert.equal(fileDiscovery().find(({ ruleId }) => ruleId === "TEST-030").status, "observed");
  const noActiveCases = fileDiscovery({ cases: [] });
  assert.equal(noActiveCases.find(({ ruleId }) => ruleId === "TEST-028").status, "observed");
  assert.equal(noActiveCases.find(({ ruleId }) => ruleId === "TEST-029").status, "observed");
  assert.equal(noActiveCases.find(({ ruleId }) => ruleId === "TEST-030").status, "violation");
  assert.equal(fileDiscovery().some(({ ruleId }) => ruleId === "TEST-031"), false);
  const skippedAlongsideActive = fileDiscovery({ cases: [
    { id: "case-active", file: testPath, expectedStatus: "active" },
    { id: "case-todo", file: testPath, expectedStatus: "todo" },
  ] });
  assert.equal(skippedAlongsideActive.find(({ ruleId }) => ruleId === "TEST-030").status, "observed",
    "an active case keeps TEST-030 satisfied when another case is skipped");
  assert.equal(skippedAlongsideActive.find(({ ruleId }) => ruleId === "TEST-031").status, "violation");

  const fingerprint = { sha256: "a".repeat(64) };
  const coverageInput = (files, covered = 1) => evaluateCoverage({
    policy: { mode: "enforce", metrics: ["lines"], thresholds: { lines: 100 }, include: [], exclude: [] },
    sources,
    report: { fingerprint, files: files.map((filename) => ({ path: filename, lines: { covered, total: 1 } })) },
    expectedFingerprint: fingerprint,
  }).findings;
  const production = sources.filter(({ role }) => role === "production").map(({ path: filename }) => filename);
  if (production.length) {
    assert.equal(coverageInput(production).find(({ ruleId }) => ruleId === "TEST-032").status, "observed");
    assert.equal(coverageInput(production.slice(1)).find(({ ruleId }) => ruleId === "TEST-032").status, "violation");
    assert.equal(coverageInput(production).find(({ ruleId }) => ruleId === "TEST-033").status, "observed");
    assert.equal(coverageInput(production, 0).find(({ ruleId }) => ruleId === "TEST-033").status, "violation");
    const withTestFile = evaluateCoverage({
      policy: { mode: "enforce", metrics: ["lines"], thresholds: { lines: 100 }, include: [], exclude: [] },
      sources: [...sources, { path: testPath, role: "test" }],
      report: { fingerprint, files: production.map((filename) => ({ path: filename, lines: { covered: 1, total: 1 } })) },
      expectedFingerprint: fingerprint,
    });
    assert.equal(withTestFile.findings.find(({ ruleId }) => ruleId === "TEST-032").status, "observed",
      "test files stay outside the production coverage denominator");
  }

  const requirement = { id: "REQ-MATRIX", variants: ["node"] };
  const linkedTest = { id: testPath, path: testPath, covers: [requirement.id], status: "active" };
  const run = { id: "case-1", testId: "case-1", file: testPath, status: "passed", fresh: true, variantId: "node" };
  const requirementFinding = (tests, runs) => evaluateRequirements({ requirements: [requirement], tests, runs })
    .findings.find(({ ruleId }) => ruleId === "TEST-034");
  assert.equal(requirementFinding([linkedTest], [run]).status, "observed");
  assert.equal(requirementFinding([], [run]).status, "violation");
  const stale = evaluateRequirements({ requirements: [requirement], tests: [linkedTest], runs: [] });
  assert.equal(stale.findings.find(({ ruleId }) => ruleId === "TEST-034").status, "observed",
    "an active requirement link satisfies TEST-034 independently of current execution evidence");
  assert.equal(stale.passed, false, "missing fresh execution evidence still leaves the overall requirement unproven");
}

/** Exercise per-ID evidence semantics and controls through the installed testing API. */
export async function verifyTestingEvidenceRuleMatrix({ testing, architecture, root, config }) {
  assert.equal(typeof testing?.inspectTestingSystem, "function", "installed testing API must expose inspectTestingSystem");
  assert.equal(typeof testing?.discoverTestingSystem, "function", "installed testing API must expose discoverTestingSystem");
  assert.equal(typeof testing?.verifyTestingEvidence, "function", "installed testing API must expose verifyTestingEvidence");
  assert.ok(root && config?.testingSystem, "provide the consumer root and config object");

  const requirement = config.testingSystem.requirements.find((entry) => entry.owner === OWNER);
  assert.ok(requirement, `fixture must declare a behavior requirement for ${OWNER}`);
  const filename = path.join(root, TEST_FILE);
  const directory = path.dirname(filename);
  const directoryExisted = fs.existsSync(directory);
  const previous = fs.existsSync(filename) ? fs.readFileSync(filename) : null;
  const write = (contents) => {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(filename, contents);
  };
  const restore = () => {
    if (previous === null) fs.rmSync(filename, { force: true });
    else {
      fs.mkdirSync(directory, { recursive: true });
      fs.writeFileSync(filename, previous);
    }
    if (!directoryExisted) fs.rmSync(directory, { recursive: true, force: true });
  };

  try {
    write(source(MATRIX_REQUIREMENT_ID));
    const initial = configure(config, {});
    const inspection = await testing.inspectTestingSystem({ root, config: initial.candidate });
    assert.notEqual(inspection.status, "configuration-error", JSON.stringify(inspection.errors ?? inspection));
    assert.equal(inspection.static.execution?.status, "not-run", "inspection must not execute a runner");
    for (const ruleId of RULES) {
      const application = ruleApplication(inspection, ruleId);
      assert.equal(application.activation.status, "active", `${ruleId} must be active for the scoped gate`);
      assert.equal(application.execution.status, "not-run");
    }
    const inventory = inspection.files ?? [];
    const sources = inventory.filter((entry) => entry.owner === OWNER && entry.role === "production");
    assertEvaluatorSemantics(architecture, sources);

    const selectedTest = inventory.find((entry) => entry.path === TEST_FILE && entry.role === "test");
    assert.ok(selectedTest, `inspection must inventory ${TEST_FILE} as a test`);
    const configuredSuite = initial.suite;
    const configuredVariant = initial.variant;
    const expectedFiles = inventory.filter((entry) => entry.role === "test" &&
      entry.assignedSuites?.includes(configuredSuite.id)).map(({ path: testPath }) => testPath);
    assert.ok(expectedFiles.includes(TEST_FILE), `${TEST_FILE} must belong to the selected primary suite`);
    const productionFiles = sources.map(({ path: sourcePath }) => sourcePath);
    assert.ok(productionFiles.length, `inspection must observe production files for ${OWNER}`);

    const discovery = async (configured) => {
      const result = await testing.discoverTestingSystem({ root, config: configured.candidate,
        suite: configured.suite.id, variant: configured.variant.id });
      assert.notEqual(result.status, "configuration-error", JSON.stringify(result.errors ?? result));
      const run = result.runs?.[0];
      assert.ok(run?.fingerprint?.value ?? run?.fingerprint?.sha256, "public discovery must provide a current suite fingerprint");
      return run.fingerprint;
    };
    const makeEvidence = (fingerprint, { negativeRule = null } = {}) => {
      const timestamp = new Date().toISOString();
      const ghost = GHOST_FILE;
      const skippedCase = "matrix-skipped-case";
      const matrixNegative = negativeRule === "matrix";
      const thresholdNegative = negativeRule === "TEST-033";
      const selectedFiles = matrixNegative ? [...expectedFiles.slice(1), ghost] : expectedFiles;
      const discoveryCases = matrixNegative ? [] : expectedFiles.map((file, index) => ({
        id: `matrix-passing-case-${index + 1}`, file, expectedStatus: "active",
      }));
      const files = matrixNegative ? productionFiles.slice(1) : productionFiles;
      const coverage = { fingerprint, tool: { id: "vitest", version: configuredSuite.runnerVersion }, format: "istanbul",
        files: files.map((sourcePath) => ({ path: sourcePath, lines: { covered: matrixNegative || thresholdNegative ? 0 : 1, total: 1 } })) };
      return {
        apiVersion: "repoatlas.test-run/v1", suiteId: configuredSuite.id, variantId: configuredVariant.id,
        runId: `matrix-${negativeRule ?? "positive"}`, runGroupId: `matrix-${negativeRule ?? "positive"}`,
        runner: { id: configuredSuite.runner, version: configuredSuite.runnerVersion }, status: "completed",
        startedAt: timestamp, finishedAt: timestamp, fingerprint,
        execution: { status: "completed", startedAt: timestamp, finishedAt: timestamp },
        shards: [{ id: configuredVariant.shards?.[0] ?? "default", status: "completed" }],
        observedFingerprint: { value: fingerprint.value ?? fingerprint.sha256, inputs: [] }, inputsUnchanged: true,
        trust: { status: "untrusted", source: "acceptance-synthetic" },
        scope: { suiteId: configuredSuite.id, variantId: configuredVariant.id, shard: configuredVariant.shards?.[0] ?? "default" },
        discovery: { level: "cases", expectedFiles, selectedFiles, cases: discoveryCases },
        attempts: matrixNegative ? [{ caseId: skippedCase, file: ghost, attempt: 1, status: "skipped" }]
          : expectedFiles.map((file, index) => ({ caseId: `matrix-passing-case-${index + 1}`, file, attempt: 1, status: "passed" })),
        coverage,
      };
    };

    const verify = async (controlForRule, negativeRule = null) => {
      write(negativeRule === "matrix" ? source(MATRIX_REQUIREMENT_ID).replace(` * @covers ${MATRIX_REQUIREMENT_ID}\n`, "")
        : source(MATRIX_REQUIREMENT_ID));
      const ruleControls = Object.fromEntries(RULES.map((ruleId) => [ruleId, controlForRule(ruleId)]));
      const configured = configure(config, { ruleControls });
      const fingerprint = await discovery(configured);
      const evidence = makeEvidence(fingerprint, { negativeRule });
      const report = await testing.verifyTestingEvidence({ root, config: configured.candidate, gate: configured.gate.id, evidence: [evidence] });
      assert.notEqual(report.status, "configuration-error", JSON.stringify(report.errors ?? report));
      assert.equal(report.passed, false, "synthetic untrusted evidence must never produce a passed gate");
      assert.equal(report.provenance?.trust, "mixed-or-untrusted", "synthetic reports must remain explicitly untrusted");
      return report;
    };

    const positive = await verify(() => ({}));
    const positiveFacts = new Map();
    for (const ruleId of RULES) {
      if (ruleId === "TEST-031") {
        assert.equal((positive.findings ?? []).some((finding) => finding.ruleId === ruleId), false,
          "a passing execution has no skipped-case violation finding");
        assert.equal((positive.diagnostics ?? []).some((entry) => entry.ruleId === ruleId), false);
        positiveFacts.set(ruleId, "no-skipped-cases");
        continue;
      }
      const findings = reportFindings(positive, ruleId);
      assert.ok(findings.every((finding) => ["observed", "passed"].includes(finding.status)),
        `${ruleId} positive facts should pass: ${JSON.stringify(findings)}`);
      positiveFacts.set(ruleId, findings.map((finding) => finding.observed ?? finding.passed ?? finding.status));
    }

    const negative = await verify(() => ({}), "matrix");
    assert.deepEqual((positive.suites ?? []).map((entry) => entry.suiteId), [configuredSuite.id],
      "the public gate must keep other declared suites outside this rule scenario");
    const negativeFacts = new Map();
    for (const ruleId of RULES) {
      if (ruleId === "TEST-033") {
        const findings = reportFindings(negative, ruleId);
        assert.ok(findings.every((finding) => ["unknown", "unavailable"].includes(finding.status)),
          `missing coverage data must leave TEST-033 unavailable: ${JSON.stringify(findings)}`);
        negativeFacts.set(ruleId, findings.map((finding) => finding.observed ?? finding.passed ?? finding.status));
        continue;
      }
      const findings = reportFindings(negative, ruleId);
      assert.ok(findings.some((finding) => finding.status === "violation"),
        `${ruleId} independent negative evidence should be rejected: ${JSON.stringify(findings)}`);
      negativeFacts.set(ruleId, findings.map((finding) => ({ status: finding.status,
        fact: finding.observed ?? finding.passed ?? finding.status })));
    }

    const controls = [
      { name: "disabled", get: () => ({ enabled: false }), enabled: false, excepted: false, diagnosticCount: 0 },
      { name: "warning", get: () => ({ severity: "warn" }), enabled: true, excepted: false, diagnosticCount: 1 },
      { name: "exact-exception", get: (ruleId) => ({ exceptions: [
        ruleId === "TEST-028" ? expectedFiles[0]
          : ["TEST-029", "TEST-031"].includes(ruleId) ? GHOST_FILE
            : ["TEST-030", "TEST-032", "TEST-033"].includes(ruleId) ? initial.suite.config : EVIDENCE_DIRECTORY,
      ] }), enabled: true, excepted: true, diagnosticCount: 0 },
    ];
    const controlAssertions = [];
    for (const control of controls) {
      const report = await verify((ruleId) => control.get(ruleId), "matrix");
      for (const ruleId of RULES) {
        const findings = reportFindings(report, ruleId);
        if (ruleId === "TEST-033") {
          assert.ok(findings.every((finding) => ["unknown", "unavailable"].includes(finding.status)));
          assert.deepEqual(findings.map((finding) => finding.observed ?? finding.passed ?? finding.status), negativeFacts.get(ruleId));
          for (const finding of findings) {
            assert.equal(finding.enabled, control.enabled);
            assert.equal(finding.excepted, control.name === "exact-exception");
            assert.equal(finding.severity, control.name === "warning" ? "warning" : "error");
          }
          assert.equal((report.diagnostics ?? []).filter((entry) => entry.ruleId === ruleId).length, 0,
            "unavailable threshold facts must not emit a TEST-033 diagnostic");
          continue;
        }
        assert.deepEqual(findings.map((finding) => ({ status: finding.status,
          fact: finding.observed ?? finding.passed ?? finding.status })), negativeFacts.get(ruleId),
        `${ruleId} ${control.name} changed observed facts`);
        assert.ok(findings.some((finding) => finding.status === "violation"));
        for (const finding of findings) {
          assert.equal(finding.enabled, control.enabled);
          assert.equal(finding.excepted,
            control.name === "exact-exception" && (finding.status === "violation" || ruleId === "TEST-034"));
          assert.equal(finding.severity, control.name === "warning" ? "warning" : "error");
        }
        const diagnostics = (report.diagnostics ?? []).filter((entry) => entry.ruleId === ruleId);
        const expectedDiagnosticCount = control.name === "warning" ? findings.filter((finding) => finding.status === "violation").length : 0;
        assert.equal(diagnostics.length, expectedDiagnosticCount, `${ruleId} ${control.name} diagnostic routing`);
        if (control.name === "warning") assert.equal(diagnostics[0].severity, "warning");
        controlAssertions.push(`${ruleId}:${control.name}`);
      }
    }

    const thresholdNegative = await verify(() => ({}), "TEST-033");
    const thresholdBaseline = reportFinding(thresholdNegative, "TEST-033");
    assert.equal(thresholdBaseline.status, "violation", "a complete below-threshold report must violate TEST-033");
    for (const control of controls) {
      const report = await verify((ruleId) => ruleId === "TEST-033" ? control.get(ruleId) : {}, "TEST-033");
      const finding = reportFinding(report, "TEST-033");
      assert.equal(finding.status, "violation", `TEST-033 ${control.name} must reject a complete but below-threshold report`);
      assert.equal(finding.observed ?? finding.passed ?? finding.status,
        thresholdBaseline.observed ?? thresholdBaseline.passed ?? thresholdBaseline.status,
        `TEST-033 ${control.name} changed the observed threshold fact`);
      assert.equal(finding.enabled, control.enabled);
      assert.equal(finding.excepted, control.excepted);
      assert.equal(finding.severity, control.name === "warning" ? "warning" : "error");
      const diagnostics = (report.diagnostics ?? []).filter((entry) => entry.ruleId === "TEST-033");
      assert.equal(diagnostics.length, control.diagnosticCount);
      if (control.name === "warning") assert.equal(diagnostics[0].severity, "warning");
      controlAssertions.push(`TEST-033:${control.name}:below-threshold`);
    }

    return { id: "testing-evidence-rules-independent-controls", status: "passed", rules: [...RULES],
      semanticPositiveRules: [...RULES], semanticNegativeRules: [...RULES], controlAssertions,
      outOfScope: { excludedSuites: (positive.suites ?? []).every((entry) => entry.suiteId === configuredSuite.id),
        selectedSuite: configuredSuite.id } };
  } finally {
    restore();
  }
}
