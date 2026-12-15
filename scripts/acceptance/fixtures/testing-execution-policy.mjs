import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { verifyExclusiveService } from "./testing-exclusive-service.mjs";
import { verifyTamperCases } from "./testing-system-tamper.mjs";

const OWNER = "application:storefront";
const STATIC_FILE = "apps/storefront/tests/src/features/orders/execution-policy.unit.test.js";
const STATIC_SOURCE = `import { spawn } from "node:child_process";
import { expect, test } from "vitest";

if (process.platform) test("conditionally registered", () => expect(true).toBe(true));
describe("one", () => {
  describe("two", () => {
    describe("three", () => {
      describe("four", () => {
  afterEach(() => {});
  afterEach(() => {});
  test.todo("replace this placeholder");
  test("empty throw matcher", () => expect(() => { throw new Error("x"); }).toThrow());
  test("unnamed snapshots", () => { expect({ total: 22 }).toMatchSnapshot(); expect({ saved: true }).toMatchSnapshot(); });
  test("starts nested analysis", () => {
    spawn(process.execPath, ["../../node_modules/@monoatlas/cli/bin/matlas.js", "check"]);
    expect(true).toBe(true);
  });
      });
    });
  });
});
`;

const profile = Object.freeze({
  scope: "all-managed-vitest",
  execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
  nestedAnalysis: { matlasCheckMaxWorkers: 1 },
});

function withRule(config, id, control) {
  const candidate = structuredClone(config);
  candidate.tooling.rules ??= {};
  candidate.tooling.rules[id] = { enabled: true, severity: "error", options: {}, exceptions: [], ...control };
  return candidate;
}

function finding(report, id) {
  return report.static?.findings?.find((entry) => entry.ruleId === id && entry.file === STATIC_FILE);
}

function diagnostic(report, id) {
  return report.static?.diagnostics?.filter((entry) => entry.ruleId === id &&
    (entry.file === STATIC_FILE || entry.location?.file === STATIC_FILE)) ?? [];
}

function collectObjects(value, predicate, result = [], seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return result;
  seen.add(value);
  if (predicate(value)) result.push(value);
  for (const child of Object.values(value)) collectObjects(child, predicate, result, seen);
  return result;
}

function ruleFinding(report, ruleId) {
  const found = collectObjects(report, (entry) => entry.ruleId === ruleId && typeof entry.status === "string");
  assert.ok(found.length, `CLI report must include ${ruleId}: ${JSON.stringify(report)}`);
  return found.at(-1);
}

function assertRuleStatus(report, ruleId, expected, message) {
  const found = ruleFinding(report, ruleId);
  assert.ok(expected.includes(found.status), `${message}; found ${found.status}: ${JSON.stringify(found)}`);
  return found;
}

function profilesFrom(report) {
  const found = collectObjects(report, (entry) => [1, 2].includes(entry.schemaVersion) && entry.identity && entry.settings &&
    Object.hasOwn(entry, "complete"));
  const unique = new Map(found.map((entry) => [
    [entry.identity.runId, entry.identity.suiteId, entry.identity.variantId, entry.identity.shard, entry.identity.projectId].join("\0"), entry,
  ]));
  return [...unique.values()];
}

/** Prove v2 policy behavior using only the installed analyzer and CLI package. */
export async function verifyTestingExecutionPolicy({ testing, cli, command, root, config, writeJson, write }) {
  assert.equal(typeof testing?.inspectTestingSystem, "function");
  assert.equal(typeof testing?.verifyTestingEvidence, "function");
  assert.ok(root && config?.testingSystem, "provide installed consumer root and config");
  const originalConfigPath = path.join(root, ".monoatlas/config.yaml");
  const originalConfigBytes = fs.readFileSync(originalConfigPath);
  const vitestConfigPath = path.join(root, "apps/storefront/vitest.config.js");
  const originalVitestConfig = fs.readFileSync(vitestConfigPath, "utf8");
  const v2 = structuredClone(config);
  v2.testingSystem.apiVersion = "monoatlas.testing-system/v2";
  v2.testingSystem.vitestPolicy = structuredClone(profile);
  write(root, STATIC_FILE, STATIC_SOURCE);

  try {
    const inspection = await testing.inspectTestingSystem({ root, config: v2 });
    assert.notEqual(inspection.status, "configuration-error", JSON.stringify(inspection.errors ?? inspection));
    assert.equal(inspection.static.execution?.status, "not-run", "inspection remains static and must not run Vitest");
    writeJson(root, ".monoatlas/config.yaml", v2);
    const cliInspection = command(cli, ["tests", "inspect"], [0, 1, 3]);
    const expectedRules = ["VITEST-019", "VITEST-032", "VITEST-033", "VITEST-034", "VITEST-035", "TEST-044"];
    const staticRules = expectedRules.filter((id) => cliInspection.value.static?.diagnostics?.some((entry) => entry.ruleId === id &&
      (entry.file === STATIC_FILE || entry.location?.file === STATIC_FILE)));
    assert.deepEqual(staticRules, expectedRules,
      `installed CLI inspection should return native and MonoAtlas diagnostics: ${JSON.stringify(cliInspection.value.static?.diagnostics)}`);
    const defaultNested = finding(cliInspection.value, "TEST-044");
    assert.equal(defaultNested?.status, "violation", "a nested matlas check without an explicit worker limit violates the v2 profile");
    for (const id of expectedRules) {
      assert.ok(cliInspection.value.static?.diagnostics?.some((entry) => entry.ruleId === id &&
        (entry.file === STATIC_FILE || entry.location?.file === STATIC_FILE)), `CLI must return diagnostic for ${id}`);
    }

    const controlled = withRule(v2, "TEST-044", { severity: "warning" });
    writeJson(root, ".monoatlas/config.yaml", controlled);
    const warning = command(cli, ["tests", "inspect"], [0, 1, 3]);
    assert.equal(finding(warning.value, "TEST-044")?.status, "violation", "severity control must not change recognized facts");
    assert.equal(finding(warning.value, "TEST-044")?.severity, "warning");
    assert.equal(diagnostic(warning.value, "TEST-044")[0]?.severity, "warning");

    const disabled = withRule(v2, "TEST-044", { enabled: false });
    writeJson(root, ".monoatlas/config.yaml", disabled);
    const disabledReport = command(cli, ["tests", "inspect"], [0, 1, 3]);
    assert.equal(finding(disabledReport.value, "TEST-044")?.enabled, false);
    assert.equal(diagnostic(disabledReport.value, "TEST-044").length, 0, "disabled controls suppress the diagnostic");

    const excepted = withRule(v2, "TEST-044", { exceptions: [STATIC_FILE] });
    writeJson(root, ".monoatlas/config.yaml", excepted);
    const exceptionReport = command(cli, ["tests", "inspect"], [0, 1, 3]);
    assert.equal(finding(exceptionReport.value, "TEST-044")?.excepted, true);
    assert.equal(diagnostic(exceptionReport.value, "TEST-044").length, 0, "an exact path exception suppresses only its diagnostic");
    fs.rmSync(path.join(root, STATIC_FILE), { force: true });

    const runtimeConfig = structuredClone(v2);
    const suite = runtimeConfig.testingSystem.suites.find(({ id }) => id === "client-unit");
    suite.files.include = ["apps/storefront/tests/src/features/orders/total.unit.test.js"];
    suite.files.exclude = [];
    assert.equal(suite.files.include.includes(STATIC_FILE), false, "the static-only fixture must not be selected by any execution case");
    runtimeConfig.testingSystem.gates = [{ id: "execution-policy-gate", scopeOwners: [OWNER],
      requiredSuites: [{ suite: suite.id, variants: ["node"] }], requiredCapabilities: [],
      policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }];
    writeJson(root, ".monoatlas/config.yaml", runtimeConfig);
    fs.rmSync(path.join(root, ".monoatlas/testing-evidence"), { recursive: true, force: true });

    const missingProof = command(cli, ["tests", "verify", "--gate", "execution-policy-gate"], [0, 1, 3]);
    assert.equal(missingProof.value.suites.find(({ id }) => id === suite.id)?.status, "insufficient", "verify must classify missing profile evidence as incomplete, not a settings violation");
    assert.equal(missingProof.value.suites.find(({ id }) => id === suite.id)?.vitestExecutionPolicy?.status, "insufficient");
    for (const id of ["TEST-046", "TEST-047", "TEST-048", "TEST-049"]) {
      assertRuleStatus(missingProof.value, id, ["unavailable", "insufficient"], `${id} without a profile must report missing proof`);
    }

    const run = (overrides = {}) => {
      const { vitestConfig = originalVitestConfig, expectedExit = 0 } = overrides;
      fs.writeFileSync(vitestConfigPath, vitestConfig);
      fs.rmSync(path.join(root, ".monoatlas/testing-evidence"), { recursive: true, force: true });
      return command(cli, ["tests", "run", "--suite", suite.id, "--variant", "node"], [expectedExit], root);
    };
    const baselineRun = run();
    assert.ok(baselineRun.value.ok === true || baselineRun.value.passed === true || baselineRun.value.status === "passed",
      `a compliant installed Vitest profile must run: ${JSON.stringify({status: baselineRun.value.status, runs: baselineRun.value.runs?.map(({status, errors, inputChanges, executionProfile, executionProfiles}) => ({status, errors, inputChanges, executionProfile, executionProfiles})), errors: baselineRun.value.errors, reasons: baselineRun.value.reasons})}`);
    const baselineProfiles = profilesFrom(baselineRun.value);
    assert.equal(baselineProfiles.length, 1, "one selected Vitest project must emit one runtime profile");
    const baseline = baselineProfiles[0];
    assert.equal(baseline.identity.suiteId, suite.id);
    assert.equal(baseline.identity.variantId, "node");
    assert.equal(baseline.identity.shard, suite.variants.find(({ id }) => id === "node").shards[0]);
    assert.equal(baseline.identity.projectId, null);
    assert.ok(baseline.identity.runId);
    assert.equal(baseline.complete, true);
    assert.ok(baseline.inputFingerprint && /^[a-f0-9]{64}$/.test(baseline.inputFingerprint));
    const baselineReceipt = collectObjects(baselineRun.value, (entry) => entry.runId === baseline.identity.runId &&
      (entry.executionProfile || entry.executionProfiles))[0];
    assert.equal(baselineReceipt?.runId, baseline.identity.runId);
    const receiptProfile = baselineReceipt.executionProfile ?? baselineReceipt.executionProfiles?.[0];
    assert.equal(receiptProfile?.identity?.runId, baseline.identity.runId);
    const receiptFingerprint = baselineReceipt?.fingerprint?.value ?? baselineReceipt?.fingerprint?.sha256;
    assert.equal(baseline.inputFingerprint, receiptFingerprint);
    assert.equal(baseline.runnerVersion, suite.runnerVersion);
    assert.equal(baseline.coverageMode, "v8", "the runtime profile records Vitest's resolved coverage provider");
    for (const key of ["pool", "isolate", "fileParallelism", "sequenceConcurrent", "maxWorkers", "maxConcurrency"]) {
      assert.ok(Object.hasOwn(baseline.settings, key), `runtime profile must record ${key}, including null when unavailable`);
    }
    assert.equal(baseline.adapterVersion,
      JSON.parse(fs.readFileSync(path.join(root, "node_modules/@monoatlas/analyzer/package.json"), "utf8")).version);
    assert.deepEqual({ pool: baseline.settings.pool, isolate: baseline.settings.isolate,
      fileParallelism: baseline.settings.fileParallelism, sequenceConcurrent: baseline.settings.sequenceConcurrent },
    { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false });
    const verified = command(cli, ["tests", "verify", "--gate", "execution-policy-gate"], [0]);
    for (const id of ["TEST-046", "TEST-047", "TEST-048", "TEST-049"]) {
      assertRuleStatus(verified.value, id, ["observed", "passed"], `${id} must pass from the stored installed-run profile`);
    }
    const inspectedAfterRun = command(cli, ["tests", "inspect"], [0, 1, 3]);
    assert.ok(profilesFrom(inspectedAfterRun.value).some(({ identity }) => identity.runId === baseline.identity.runId),
      "inspection must expose the latest installed runtime profile");
    for (const id of ["TEST-046", "TEST-047", "TEST-048", "TEST-049"]) {
      assertRuleStatus(inspectedAfterRun.value, id, ["observed", "passed"], `${id} inspection must show the current compliant profile assessment`);
    }

    const tamper = process.env.MONOATLAS_ACCEPTANCE_BASELINE_ONLY === "1" ? null
      : await verifyTamperCases({ testing, root, config: runtimeConfig, run, writeJson });
    const exclusiveService = tamper
      ? await verifyExclusiveService({ root, testing, config: runtimeConfig, writeJson }) : null;
    const replacement = (patches) => originalVitestConfig.replace("coverage: { enabled: true",
      `${patches.join(", ")}, coverage: { enabled: true`);
    const warningRun = run({ vitestConfig: replacement(["fileParallelism: false"]) });
    assert.ok(warningRun.value.ok === true || warningRun.value.passed === true || warningRun.value.status === "passed",
      `TEST-047 is a warning and must not fail the run: ${JSON.stringify(warningRun.value)}`);
    assert.equal(ruleFinding(warningRun.value, "TEST-047").severity, "warning");
    const warningVerify = command(cli, ["tests", "verify", "--gate", "execution-policy-gate"], [0]);
    const warningFinding = assertRuleStatus(warningVerify.value, "TEST-047", ["violation", "failed"], "TEST-047 must report the disabled file-parallelism fact");
    assert.ok(["warning", "warn"].includes(warningFinding.severity));

    const mismatchCases = [
      ["isolate: false", "TEST-046"], ["pool: \"threads\"", "TEST-048"],
      ["sequence: { concurrent: true }", "TEST-049"],
    ];
    for (const [setting, id] of mismatchCases) {
      const failedRun = run({ vitestConfig: replacement([setting]), expectedExit: 1 });
      assert.ok(failedRun.value.passed === false || failedRun.value.status === "failed", `${id} must fail an installed profile run`);
      const failedVerify = command(cli, ["tests", "verify", "--gate", "execution-policy-gate"], [1]);
      assertRuleStatus(failedVerify.value, id, ["violation", "failed"], `${id} must fail installed gate verification`);
    }

    const legacy = structuredClone(config);
    assert.equal(legacy.testingSystem.apiVersion, "monoatlas.testing-system/v1");
    delete legacy.testingSystem.vitestPolicy;
    writeJson(root, ".monoatlas/config.yaml", legacy);
    const legacyInspection = await testing.inspectTestingSystem({ root, config: legacy });
    assert.notEqual(legacyInspection.status, "configuration-error", "v1 remains readable alongside explicit v2");
    assert.equal(legacyInspection.static?.findings?.some(({ ruleId }) => ruleId === "TEST-044"), false,
      "v1 does not acquire v2-only profile checks by default");
    const legacyCliInspection = command(cli, ["tests", "inspect"], [0, 1, 3]);
    assert.equal(legacyCliInspection.value.static?.findings?.some(({ ruleId }) => ruleId === "TEST-044"), false,
      "the installed CLI preserves v1 behavior after exercising v2");

    return { id: "v2-execution-policy-static-controls-and-v1-compatibility", status: "passed",
      profile, tamper, exclusiveService, diagnostics: staticRules, controls: ["warning", "disabled", "exact-exception"],
      execution: { passingProfile: "passed", blockingMismatches: ["TEST-046", "TEST-048", "TEST-049"],
        warningMismatch: "TEST-047", missingProfile: "insufficient" },
      cli: cliInspection.value.status ?? "inspected", v1: legacyCliInspection.value.status ?? legacyInspection.status ?? "inspected" };
  } finally {
    fs.writeFileSync(originalConfigPath, originalConfigBytes);
    fs.writeFileSync(vitestConfigPath, originalVitestConfig);
    fs.rmSync(path.join(root, STATIC_FILE), { force: true });
  }
}
