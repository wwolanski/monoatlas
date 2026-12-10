import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const OWNER = "application:storefront";
const RULES = Object.freeze([
  "TEST-008", "TEST-009", "TEST-010", "TEST-011", "TEST-012",
  "TEST-025", "TEST-026", "TEST-027", "TEST-035", "TEST-036", "VITEST-003",
]);
const DIAGNOSTIC_RULES = new Set(["TEST-008", "TEST-026", "TEST-027", "TEST-035", "TEST-036", "VITEST-003"]);
const TARGET = `${OWNER}#unit:orders#responsibility:src/features/orders`;
const assertBody = `import { expect, test } from "vitest";\ntest("observes the order behavior", () => { expect(22).toBe(22); });\n`;

function scenarioHeader(id, target = TARGET) {
  return `/*\n * @scenario-id ${id}\n * @targets ${target}\n * @scenario The selected order behavior remains observable.\n * @flow The test invokes the behavior and checks its result.\n * @expect The test records the expected result.\n */\n`;
}

function integrationBody(id, body, target = TARGET) {
  return `${scenarioHeader(id, target)}${body}`;
}

function cloneSuite(config, id) {
  const suite = config.testingSystem.suites.find((entry) => entry.id === id);
  assert.ok(suite, `fixture must declare suite ${id}`);
  return structuredClone(suite);
}

function suiteForFile(config, { from = "client-unit", id, runner, kind = "unit", file, requiredCapabilities, coverage = "none" }) {
  const suite = cloneSuite(config, from);
  suite.id = id;
  suite.runner = runner ?? suite.runner;
  suite.kind = kind;
  suite.runnerVersion = runner === "node-test" ? process.version.slice(1) : suite.runnerVersion;
  suite.bridgeVersion = null;
  suite.cwd = runner === "node-test" ? "." : suite.cwd;
  suite.config = runner === "node-test" ? null : suite.config;
  suite.files = { include: [file], exclude: [] };
  suite.requiredCapabilities = requiredCapabilities ?? (runner === "node-test" ? ["discovery", "results"] : [...suite.requiredCapabilities]);
  suite.coverage = coverage === "none"
    ? { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } : suite.coverage;
  suite.participants = structuredClone(suite.participants ?? []);
  return suite;
}

function withSuite(config, suite) {
  const candidate = structuredClone(config);
  candidate.testingSystem.suites.push(suite);
  return candidate;
}

function withRuleControl(config, ruleId, value) {
  const candidate = structuredClone(config);
  candidate.tooling.rules ??= {};
  candidate.tooling.rules[ruleId] = {
    enabled: true, severity: "error", options: {}, exceptions: [], ...value,
  };
  return candidate;
}

function orphanOwnerConfig(config) {
  const candidate = structuredClone(config);
  const system = candidate.testingSystem;
  system.owners = system.owners.filter(({ owner }) => owner !== "repository");
  system.suites = system.suites.filter(({ owner }) => owner !== "repository");
  for (const gate of system.gates) {
    gate.scopeOwners = gate.scopeOwners.filter((owner) => owner !== "repository");
    gate.requiredSuites = gate.requiredSuites.filter(({ suite }) => suite !== "repository-unit");
  }
  return candidate;
}

function missingSuiteConfig(config, file) {
  const candidate = structuredClone(config);
  for (const suite of candidate.testingSystem.suites.filter(({ owner }) => owner === OWNER)) {
    suite.files.exclude = [...new Set([...(suite.files.exclude ?? []), file])];
  }
  return candidate;
}

function diagnosticsAt(report, ruleId, file) {
  return report.static.diagnostics.filter((entry) => entry.ruleId === ruleId &&
    (entry.location?.file === file || entry.file === file));
}

function findingAt(report, ruleId, file) {
  return report.static.findings.find((entry) => entry.ruleId === ruleId && entry.file === file);
}

function appRule(report, ruleId) {
  const owner = report.architecture?.owners?.find((entry) => entry.owner === OWNER);
  assert.ok(owner, `inspection must project ${OWNER}`);
  const projected = owner.ruleApplications.find((entry) => entry.ruleId === ruleId);
  assert.ok(projected, `inspection must project ${ruleId} for ${OWNER}`);
  return projected;
}

function inventoryFacts(report, file) {
  const entry = report.files?.find((item) => item.path === file) ?? report.static.inventory?.files?.find((item) => item.path === file);
  return entry ? { role: entry.role, owner: entry.owner, level: entry.level, runner: entry.runner ?? null,
    assignedSuites: entry.assignedSuites ?? [] } : null;
}

function writtenDirectories(root, files) {
  const directories = new Set();
  for (const { path: relative } of files) {
    let directory = path.dirname(path.join(root, relative));
    while (directory !== root && directory.startsWith(`${root}${path.sep}`)) {
      if (!fs.existsSync(directory)) directories.add(directory);
      directory = path.dirname(directory);
    }
  }
  return [...directories].sort((left, right) => right.length - left.length);
}

const cases = (config) => {
  const app = "apps/storefront";
  const unitRoot = `${app}/tests/src/features/orders`;
  const unitTarget = `${OWNER}#unit:orders#responsibility:src/features/orders`;
  const nodeFile = `${unitRoot}/async-assertion.unit.test.js`;
  const browserFile = `${app}/tests/e2e/browser-operation.e2e.test.js`;
  const nodeSuite = suiteForFile(config, { id: "static-matrix-node-unit", runner: "node-test", file: nodeFile });
  const browserBody = integrationBody("static-rule-036-browser-operation", [
    'import { expect, test } from "@playwright/test";',
    'test("waits for the browser assertion", async ({ page }) => {',
    '  page.goto("/");',
    '  await expect(page).toBeTruthy();',
    '});',
    "",
  ].join("\n"), OWNER);
  const browserVariants = integrationBody("static-rule-003-browser-variants", [
    'import { expect, test } from "@playwright/test";',
    'for (const scenario of ["moderator", "author"]) {',
    '  test(scenario, async ({ request }) => {',
    '    const response = await request.get("/");',
    '    if (scenario === "moderator") expect(response.status()).toBe(200);',
    '    else expect(response.status()).toBe(403);',
    '  });',
    '}',
    "",
  ].join("\n"), OWNER);
  const participantsFile = `${app}/tests/e2e/participant-topology.e2e.test.js`;
  const participantsBody = integrationBody("static-rule-025-participant-topology", [
    'import { expect, test } from "@playwright/test";',
    'import { spawn } from "node:child_process";',
    'test("recognizes the workspace participant", () => {',
    '  spawn(process.execPath, ["../../services/api/src/modules/orders/order.js"]);',
    '  expect(true).toBe(true);',
    '});',
    "",
  ].join("\n"), OWNER);
  const participantPositive = structuredClone(config);
  const positiveE2e = participantPositive.testingSystem.suites.find(({ id }) => id === "browser-e2e");
  positiveE2e.files = { include: [participantsFile], exclude: [] };
  positiveE2e.participants = positiveE2e.participants.map((entry) => entry.owner === "application:api"
    ? { ...entry, kind: "real" } : entry);
  const nodePositive = withSuite(config, nodeSuite);
  const noNodeOverlap = nodePositive.testingSystem.suites.find(({ id }) => id === "client-unit");
  noNodeOverlap.files.exclude = [...new Set([...(noNodeOverlap.files.exclude ?? []), nodeFile])];

  const overlapFile = `${unitRoot}/overlapping-suite.unit.test.js`;
  const overlapSuite = suiteForFile(config, { id: "static-matrix-overlap", file: overlapFile });
  const mismatchPath = `${app}/tests/e2e/directory-level.integration.test.js`;
  const mismatchSuite = cloneSuite(config, "browser-e2e");
  mismatchSuite.id = "static-matrix-directory-mismatch";
  mismatchSuite.files = { include: [mismatchPath], exclude: [] };

  return [
    { id: "TEST-008", positiveFile: `${unitRoot}/mirror.unit.test.js`, positiveContents: assertBody,
      negativeFile: `${unitRoot}/nested/misplaced.unit.test.js`, negativeContents: assertBody, negativeConfig: config },
    { id: "TEST-009", positiveFile: `${unitRoot}/explicit-level.unit.test.js`, positiveContents: assertBody,
      negativeFile: `${unitRoot}/implicit-level.test.js`, negativeContents: assertBody, negativeConfig: config },
    { id: "TEST-010", positiveFile: "tests/scripts/identity.unit.test.mjs", positiveContents: null,
      negativeFile: "unmodeled/stray-executable.unit.test.js", negativeContents: assertBody,
      negativeConfig: orphanOwnerConfig(config) },
    { id: "TEST-011", positiveFile: `${unitRoot}/subject-location.unit.test.js`, positiveContents: assertBody,
      negativeFile: `${app}/tests/src/features/catalog/misplaced-subject.unit.test.js`,
      negativeContents: `${scenarioHeader("static-rule-011-wrong-location", unitTarget)}${assertBody}`,
      negativeConfig: config },
    { id: "TEST-012", positiveFile: browserFile, positiveContents: browserBody,
      negativeFile: mismatchPath, negativeContents: browserBody,
      negativeConfig: withSuite(config, mismatchSuite) },
    { id: "TEST-025", positiveFile: participantsFile, positiveContents: participantsBody,
      positiveConfig: participantPositive, negativeFile: participantsFile, negativeContents: participantsBody,
      negativeConfig: config },
    { id: "TEST-026", positiveFile: `${unitRoot}/assigned-primary.unit.test.js`, positiveContents: assertBody,
      negativeFile: `${unitRoot}/unassigned-primary.unit.test.js`, negativeContents: assertBody,
      negativeConfig: missingSuiteConfig(config, `${unitRoot}/unassigned-primary.unit.test.js`) },
    { id: "TEST-027", positiveFile: overlapFile, positiveContents: assertBody,
      negativeFile: overlapFile, negativeContents: assertBody,
      negativeConfig: withSuite(config, overlapSuite) },
    { id: "TEST-035", positiveFile: nodeFile,
      positiveContents: 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("observes stored rejection", async () => { const result = assert.rejects(Promise.reject(new Error("expected"))); await result; });\n',
      positiveConfig: nodePositive, negativeFile: nodeFile,
      negativeContents: 'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("can exit before observing rejection", async () => { const result = assert.rejects(Promise.reject(new Error("expected"))); if (process.platform === "win32") return; await result; });\n',
      negativeConfig: nodePositive },
    { id: "TEST-036", positiveFile: browserFile, positiveContents: browserBody.replace('page.goto("/");', 'await page.goto("/");'),
      positiveConfig: config, negativeFile: browserFile, negativeContents: browserBody,
      negativeConfig: config },
    { id: "VITEST-003", positiveFile: browserFile, positiveContents: browserVariants,
      negativeFile: browserFile, negativeContents: browserVariants
        .replace('if (scenario === "moderator")', 'if (response.ok())')
        .replace('else expect(response.status()).toBe(403);', 'expect(scenario).toBeDefined();') },
  ];
};

/** Verify testing-system static rule behavior through the installed public inspection API. */
export async function verifyTestingStaticRuleMatrix({ testing, root, config }) {
  assert.equal(typeof testing?.inspectTestingSystem, "function", "installed testing API must expose inspectTestingSystem");
  assert.ok(root && config?.testingSystem, "provide the consumer root and testing-system declaration");
  const beforeConfig = JSON.stringify(config);
  const payloadFile = "apps/storefront/tests/fixtures/ignored-payload.unit.test.js";
  const payloadContents = 'import { expect, test } from "vitest"; test("is payload", () => { expect(true).toBe(false); });\n';

  const inspectWithFiles = async (files, input) => {
    const touched = [...files, { path: payloadFile, contents: payloadContents }];
    const paths = new Map(touched.map(({ path: relative }) => {
      const filename = path.join(root, relative);
      return [relative, fs.existsSync(filename) ? fs.readFileSync(filename) : null];
    }));
    const cleanup = writtenDirectories(root, touched);
    try {
      for (const { path: relative, contents } of touched) {
        const filename = path.join(root, relative);
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        if (contents === null) continue;
        fs.writeFileSync(filename, contents);
      }
      const report = await testing.inspectTestingSystem({ root, config: input });
      assert.notEqual(report.status, "configuration-error", JSON.stringify(report.errors ?? report));
      assert.equal(report.static.execution?.status, "not-run", "inspection must not execute a test runner");
      return report;
    } finally {
      for (const [relative, contents] of paths) {
        const filename = path.join(root, relative);
        if (contents === null) fs.rmSync(filename, { force: true });
        else {
          fs.mkdirSync(path.dirname(filename), { recursive: true });
          fs.writeFileSync(filename, contents);
        }
      }
      for (const directory of cleanup) {
        try { fs.rmdirSync(directory); } catch { /* Existing or non-empty directories are retained. */ }
      }
    }
  };

  const matrix = cases(config);
  const assertions = [];
  for (const entry of matrix) {
    assert.ok(RULES.includes(entry.id), `unregistered matrix rule ${entry.id}`);
    const positiveConfig = entry.positiveConfig ?? config;
    const positiveFiles = entry.positiveContents === null ? [] : [{ path: entry.positiveFile, contents: entry.positiveContents }];
    const positive = await inspectWithFiles(positiveFiles, structuredClone(positiveConfig));
    const positiveFinding = findingAt(positive, entry.id, entry.positiveFile);
    if (DIAGNOSTIC_RULES.has(entry.id)) {
      assert.deepEqual(diagnosticsAt(positive, entry.id, entry.positiveFile), [], `${entry.id} valid control must pass`);
    } else {
      assert.equal(positiveFinding?.status, "passed", `${entry.id} valid control must pass: ${JSON.stringify(positiveFinding)}`);
    }
    if (entry.id.startsWith("TEST-")) {
      const projectedPositive = appRule(positive, entry.id);
      assert.equal(projectedPositive.activation.status, "active", `${entry.id} must be active for the declared owner`);
      assert.equal(projectedPositive.execution.status, "not-run");
    }
    const positiveInventory = inventoryFacts(positive, entry.positiveFile);
    if (entry.id === "TEST-026" || entry.id === "TEST-027") {
      assert.equal(positiveInventory?.assignedSuites?.length, 1, `${entry.id} positive file must have one primary suite`);
    }
    if (entry.id === "TEST-035") assert.equal(positiveInventory?.runner, "node-test");
    if (entry.id === "TEST-036") assert.equal(positiveInventory?.runner, "playwright");
    const payloadFindings = positive.static.findings.filter((finding) => finding.ruleId === entry.id && finding.file === payloadFile);
    assert.equal(inventoryFacts(positive, payloadFile)?.role, "fixture", "the control payload must be classified as a fixture");
    assert.deepEqual(payloadFindings, [], `${entry.id} must ignore payload fixture files`);
    assert.deepEqual(diagnosticsAt(positive, entry.id, payloadFile), [], `${entry.id} must not diagnose a payload fixture`);

    const negativeContents = entry.negativeContents ?? entry.positiveContents;
    const negative = await inspectWithFiles([{ path: entry.negativeFile, contents: negativeContents }],
      structuredClone(entry.negativeConfig ?? config));
    const negativeFinding = findingAt(negative, entry.id, entry.negativeFile);
    const negativeDiagnostics = diagnosticsAt(negative, entry.id, entry.negativeFile);
    if (DIAGNOSTIC_RULES.has(entry.id)) {
      assert.equal(negativeDiagnostics.length, 1, `${entry.id} semantic negative must emit one diagnostic: ${JSON.stringify(negativeDiagnostics)}`);
    } else {
      assert.equal(negativeFinding?.status, "violation", `${entry.id} semantic negative must be rejected: ${JSON.stringify(negativeFinding)}`);
    }
    const negativeInventory = inventoryFacts(negative, entry.negativeFile);
    const controls = [
      { name: "disabled", config: { enabled: false, severity: "error", options: {}, exceptions: [] }, count: 0, enabled: false, excepted: false },
      { name: "warning", config: { enabled: true, severity: "warn", options: {}, exceptions: [] }, count: 1, enabled: true, excepted: false },
      { name: "exact-exception", config: { enabled: true, severity: "error", options: {}, exceptions: [entry.negativeFile] }, count: 0, enabled: true, excepted: true },
    ];
    for (const control of controls) {
      const controlledConfig = withRuleControl(entry.negativeConfig ?? config, entry.id, control.config);
      const report = await inspectWithFiles([{ path: entry.negativeFile, contents: negativeContents }], controlledConfig);
      const finding = findingAt(report, entry.id, entry.negativeFile);
      if (finding) {
        assert.equal(finding.status, "violation", `${entry.id} ${control.name} must preserve its semantic finding`);
        assert.deepEqual(finding.observed, negativeFinding?.observed, `${entry.id} ${control.name} changed observed evaluator facts`);
        assert.equal(finding.enabled, control.enabled);
        assert.equal(finding.excepted, control.excepted);
        assert.equal(finding.severity, control.name === "warning" ? "warning" : "error");
      }
      assert.deepEqual(inventoryFacts(report, entry.negativeFile), negativeInventory,
        `${entry.id} ${control.name} must preserve observed inventory facts`);
      const diagnostics = diagnosticsAt(report, entry.id, entry.negativeFile);
      assert.equal(diagnostics.length, control.count, `${entry.id} ${control.name} diagnostic count`);
      if (control.name === "warning") {
        assert.equal(diagnostics[0].severity, "warning");
        assert.deepEqual(diagnostics[0].evidence, negativeDiagnostics[0].evidence,
          `${entry.id} warning control changed observed checker evidence`);
      }
      if (entry.id.startsWith("TEST-")) {
        const projected = appRule(report, entry.id);
        assert.equal(projected.controls.enabled, control.enabled);
        assert.equal(projected.controls.severity, control.config.severity);
        assert.deepEqual(projected.controls.exceptions, control.config.exceptions);
        assert.equal(projected.execution.status, "not-run");
      }
      assertions.push(`${entry.id}:${control.name}`);
    }
    assertions.push(`${entry.id}:positive-and-semantic-negative`);
  }
  assert.equal(JSON.stringify(config), beforeConfig, "matrix must not mutate the supplied declaration");
  return { id: "testing-static-rule-controls", status: "passed", rules: [...RULES], assertions };
}
