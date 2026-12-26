import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const HEADER_RULES = Object.freeze([
  "TEST-013", "TEST-014", "TEST-015", "TEST-016", "TEST-017", "TEST-018",
  "TEST-019", "TEST-020", "TEST-021", "TEST-022", "TEST-023", "TEST-024",
]);
const OWNER = "application:storefront";
const TEST_FILE = "apps/storefront/tests/integration/header-matrix.integration.test.js";
const DUPLICATE_FILE = "apps/storefront/tests/integration/header-matrix-duplicate.integration.test.js";

function header({ id = "header-matrix-order-persistence", target = OWNER,
  covers = "ORDER-PERSISTED-001", omit = null, duplicateFlow = false } = {}) {
  const fields = [
    ["scenario-id", id], ["targets", target], ["covers", covers],
    ["scenario", "A saved order retains its total after reload."],
    ["flow", "The order is saved and then loaded again."],
    ["expect", "The persisted order total remains 22."],
  ].filter(([tag]) => tag !== omit);
  if (duplicateFlow) fields.push(["flow", "The order is loaded after persistence."]);
  return ["/*", ...fields.map(([tag, value]) => ` * @${tag} ${value}`), " */"].join("\n");
}

function testSource(block, { afterImport = false } = {}) {
  const registration = 'import { expect, test } from "vitest";\ntest("order persistence", () => { expect(22).toBe(22); });\n';
  return afterImport ? `${registration}\n${block}\n` : `${block}\n\n${registration}`;
}

function scenario(ruleId) {
  const valid = header();
  const mutations = {
    "TEST-013": () => testSource(""),
    "TEST-014": () => testSource(`${valid}\n\n${valid}`),
    "TEST-015": () => testSource(valid, { afterImport: true }),
    "TEST-016": () => testSource(header({ duplicateFlow: true })),
    "TEST-017": () => testSource(header({ omit: "scenario-id" })),
    "TEST-018": () => testSource(header({ omit: "targets" })),
    "TEST-019": () => testSource(header({ omit: "scenario" })),
    "TEST-020": () => testSource(header({ omit: "flow" })),
    "TEST-021": () => testSource(header({ omit: "expect" })),
    "TEST-022": () => testSource(header({ target: "application:storefront#responsibility:src/does-not-exist" })),
    "TEST-023": () => testSource(header({ covers: "UNKNOWN-REQUIREMENT-001" })),
    "TEST-024": () => testSource(valid),
  };
  return mutations[ruleId]();
}

function relativeFile(root, filename) {
  if (typeof filename !== "string") return null;
  const relative = path.isAbsolute(filename) ? path.relative(root, filename) : filename;
  return relative.split(path.sep).join("/");
}

function targetDiagnostics(report, ruleId, root) {
  return report.static.diagnostics.filter((entry) => entry.ruleId === ruleId &&
    relativeFile(root, entry.location?.file ?? entry.file) === TEST_FILE);
}

function targetFinding(report, ruleId) {
  const finding = report.static.findings.find((entry) => entry.ruleId === ruleId && entry.file === TEST_FILE);
  assert.ok(finding, `inspect did not return ${ruleId} for ${TEST_FILE}`);
  return finding;
}

function application(report, ruleId) {
  const owner = report.architecture?.owners?.find((entry) => entry.owner === OWNER);
  assert.ok(owner, `inspect did not project ${OWNER}`);
  const item = owner.ruleApplications.find((entry) => entry.ruleId === ruleId);
  assert.ok(item, `inspect did not project ${ruleId} for ${OWNER}`);
  return item;
}

function configFor(config, ruleId, control) {
  const candidate = structuredClone(config);
  candidate.testingSystem.suites = candidate.testingSystem.suites.filter((suite) => suite.id !== "header-matrix-integration");
  const base = candidate.testingSystem.suites.find((suite) => suite.owner === OWNER);
  assert.ok(base, `fixture must declare a suite for ${OWNER}`);
  candidate.testingSystem.suites.push({
    ...structuredClone(base), id: "header-matrix-integration", kind: "integration",
    files: { include: ["apps/storefront/tests/integration/**/*.integration.test.js"], exclude: [] },
  });
  candidate.tooling.rules ??= {};
  if (ruleId) candidate.tooling.rules[ruleId] = { enabled: true, severity: "error", options: {}, exceptions: [], ...control };
  return candidate;
}

/** Exercise installed inspection of each independently broken scenario-header obligation. */
export async function verifyTestingHeaderMatrix({ testing, root, config }) {
  assert.equal(typeof testing?.inspectTestingSystem, "function", "installed testing API must expose inspectTestingSystem");
  assert.ok(root && config?.testingSystem, "provide the consumer root and config object");
  const requirement = config.testingSystem.requirements.find((entry) => entry.owner === OWNER);
  assert.ok(requirement, `fixture must declare a behavior requirement for ${OWNER}`);

  const write = (relative, contents) => {
    const filename = path.join(root, relative);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, contents);
  };
  const inspect = async (input) => {
    const report = await testing.inspectTestingSystem({ root, config: input });
    assert.notEqual(report.status, "configuration-error", JSON.stringify(report.errors ?? report));
    assert.equal(report.static.execution?.status, "not-run", "inspection must not execute a runner");
    return report;
  };
  const withVariant = async (contents, input, duplicateContents = null) => {
    const relatives = [TEST_FILE, DUPLICATE_FILE];
    const directory = path.join(root, "apps/storefront/tests/integration");
    const directoryExisted = fs.existsSync(directory);
    const saved = new Map(relatives.map((relative) => {
      const filename = path.join(root, relative);
      return [relative, fs.existsSync(filename) ? fs.readFileSync(filename) : null];
    }));
    try {
      write(TEST_FILE, contents);
      if (duplicateContents === null) fs.rmSync(path.join(root, DUPLICATE_FILE), { force: true });
      else write(DUPLICATE_FILE, duplicateContents);
      return await inspect(input);
    } finally {
      for (const [relative, previous] of saved) {
        const filename = path.join(root, relative);
        if (previous === null) fs.rmSync(filename, { force: true });
        else {
          fs.mkdirSync(path.dirname(filename), { recursive: true });
          fs.writeFileSync(filename, previous);
        }
      }
      if (!directoryExisted) fs.rmSync(directory, { recursive: true, force: true });
    }
  };

  const requirementHeader = header({ covers: requirement.id });
  const sample = header({ id: "${file}" });
  const examples = [
    'const label = file => `input: ${file}`;',
    'const source = file => `' + sample + '`;',
    'const lines = ' + JSON.stringify(sample.split("\n")) + '.join("\\n");',
  ].join("\n");
  const positive = await withVariant(testSource(requirementHeader) + examples, configFor(config));
  for (const ruleId of HEADER_RULES) {
    const finding = targetFinding(positive, ruleId);
    assert.equal(finding.status, "passed", `${ruleId} should pass for a valid scenario header: ${JSON.stringify(finding)}`);
    assert.deepEqual(targetDiagnostics(positive, ruleId, root), [], `${ruleId} should not emit a diagnostic for the valid header`);
    const projected = application(positive, ruleId);
    assert.equal(projected.activation.status, "active", `${ruleId} should be active for this owner`);
    assert.equal(projected.execution.status, "not-run");
    const outsideScope = positive.static.findings.find((item) => item.ruleId === ruleId && item.file === "tests/scripts/identity.unit.test.mjs");
    assert.equal(outsideScope?.status, "not-applicable", `${ruleId} must remain out of scope for a unit file without a voluntary header`);
  }

  const assertions = [];
  for (const ruleId of HEADER_RULES) {
    const mutantContents = scenario(ruleId);
    const duplicateContents = ruleId === "TEST-024" ? testSource(requirementHeader) : null;
    const broken = await withVariant(mutantContents, configFor(config), duplicateContents);
    const negativeFinding = targetFinding(broken, ruleId);
    assert.equal(negativeFinding.status, "violation", `${ruleId} mutant must be rejected: ${JSON.stringify(negativeFinding)}`);
    assertions.push(`${ruleId}:independent-mutant`);

    const controls = [
      { name: "disabled", value: { enabled: false }, diagnosticCount: 0, enabled: false, excepted: false },
      { name: "warning", value: { enabled: true, severity: "warn" }, diagnosticCount: 1, enabled: true, excepted: false },
      { name: "exception", value: { enabled: true, exceptions: [TEST_FILE] }, diagnosticCount: 0, enabled: true, excepted: true },
    ];
    for (const control of controls) {
      const report = await withVariant(mutantContents, configFor(config, ruleId, control.value), duplicateContents);
      const finding = targetFinding(report, ruleId);
      assert.equal(finding.status, "violation", `${ruleId} ${control.name} control must preserve observed facts`);
      assert.deepEqual(finding.observed, negativeFinding.observed, `${ruleId} ${control.name} control changed the observed fact`);
      assert.equal(finding.enabled, control.enabled, `${ruleId} ${control.name} enabled state`);
      assert.equal(finding.excepted, control.excepted, `${ruleId} ${control.name} exception state`);
      assert.equal(finding.severity, control.name === "warning" ? "warning" : "error");
      const diagnostics = targetDiagnostics(report, ruleId, root);
      assert.equal(diagnostics.length, control.diagnosticCount, `${ruleId} ${control.name} diagnostic emission`);
      if (control.name === "warning") assert.equal(diagnostics[0].severity, "warning");
      const projected = application(report, ruleId);
      assert.equal(projected.controls.enabled, control.enabled);
      assert.equal(projected.controls.severity, control.name === "warning" ? "warn" : "error");
      if (control.name === "exception") assert.deepEqual(projected.controls.exceptions, [TEST_FILE]);
      assertions.push(`${ruleId}:${control.name}-control`);
    }
  }

  const missingBoth = requirementHeader.split("\n").filter((line) => !/^\s*\* @(?:flow|expect)\b/.test(line)).join("\n");
  for (const exceptedRule of ["TEST-020", "TEST-021"]) {
    const other = exceptedRule === "TEST-020" ? "TEST-021" : "TEST-020";
    const report = await withVariant(testSource(missingBoth), configFor(config, exceptedRule, { enabled: true, exceptions: [TEST_FILE] }));
    assert.equal(targetFinding(report, exceptedRule).status, "violation");
    assert.equal(targetFinding(report, exceptedRule).excepted, true);
    assert.equal(targetDiagnostics(report, exceptedRule, root).length, 0);
    assert.equal(targetFinding(report, other).status, "violation");
    assert.equal(targetFinding(report, other).excepted, false);
    assert.equal(targetDiagnostics(report, other, root).length, 1, "excepting one missing declaration must not hide the other");
    assertions.push(`${exceptedRule}:simultaneous-missing-flow-expect`);
  }

  return { id: "header-rules-independent-controls", status: "passed", rules: [...HEADER_RULES],
    positiveRules: [...HEADER_RULES], outOfScopeRules: [...HEADER_RULES], assertions };
}
