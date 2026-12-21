import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const STATIC_FILE = "apps/storefront/tests/src/features/orders/v3-execution-policy.unit.test.js";
const SEQUENTIAL_FILE = "apps/storefront/tests/src/features/orders/v3-sequential-control.unit.test.js";
const OUTSIDE_FILE = "apps/storefront/tests/src/features/orders/v3-outside.fixture.js";
const DOM_FILE = "apps/storefront/tests/src/features/orders/dom.unit.test.js";
const QUALITY_FILE = "apps/storefront/tests/src/features/orders/vitest-quality.unit.test.js";

const profile = {
  scope: "all-managed-vitest",
  execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
  nestedAnalysis: { matlasCheckMaxWorkers: 1 },
};

const concurrentSource = `import { expect, test, vi } from "vitest";

const initialized = true;
vi.mock("./order-mock.js");

test.concurrent("global clock mutation is visible", () => {
  vi.useFakeTimers();
  expect(true).toBe(true);
});

test.concurrent("global property mutation is visible", () => {
  globalThis.__monoatlasAcceptance = initialized;
  expect(true).toBe(true);
});

test.concurrent("process cwd mutation is visible", () => {
  process.chdir(".");
  expect(true).toBe(true);
});
`;

const sequentialSource = `import { test, vi } from "vitest";

test("sequential process state changes are outside the concurrent rule", () => {
  vi.useRealTimers();
  globalThis.__monoatlasAcceptance = true;
  process.chdir(".");
});
`;

const domSource = `/** @vitest-environment jsdom */
import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

test("renders a React control in the jsdom module environment", () => {
  render(React.createElement("button", { type: "button" }, "Save order"));
  expect(screen.getByRole("button", { name: "Save order" })).toBeTruthy();
});
`;

const qualitySource = `import { expect, test, vi } from "vitest";

test("missing assertion control", () => {});
test("floating async assertion control", async () => {
  expect(Promise.resolve(true)).resolves.toBe(true);
});
test("misplaced hoisted mock control", () => {
  vi.mock("./order-mock.js");
  expect(true).toBe(true);
});

vi.mock("./order-mock.js");
`;

function diagnosticsAt(report, filename) {
  return report.static?.diagnostics?.filter((entry) => entry.file === filename || entry.location?.file === filename) ?? [];
}

function collect(value, predicate, result = [], seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return result;
  seen.add(value);
  if (predicate(value)) result.push(value);
  for (const child of Object.values(value)) collect(child, predicate, result, seen);
  return result;
}

function executionFinding(report, ruleId) {
  const findings = collect(report, (entry) => entry.ruleId === ruleId && typeof entry.status === "string");
  assert.ok(findings.length, `execution report must include ${ruleId}: ${JSON.stringify(report)}`);
  return findings.at(-1);
}

function concurrentCommand(cli, args, root, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args, "--format", "json", "--full"], {
      cwd: root,
      env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (status, signal) => {
      const output = Buffer.concat(stdout).toString("utf8");
      const errors = Buffer.concat(stderr).toString("utf8");
      if (status !== 0) return reject(new Error(`${args.join(" ")} exited ${status} (${signal})\n${output}\n${errors}`));
      try { resolve(JSON.parse(output)); }
      catch (error) { reject(new Error(`Expected JSON for ${args.join(" ")}: ${output}\n${errors}`, { cause: error })); }
    });
  });
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", timeout: 30_000,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `git ${args.join(" ")} failed\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

function removeAppliedPlanRecord(root, response, required = false) {
  const planId = response.value.plan?.id ?? response.value.plan?.planId ?? response.value.application?.planId;
  if (typeof planId !== "string") {
    assert.equal(required, false, `migration apply must return a plan identity: ${JSON.stringify(response.value)}`);
    return null;
  }
  const digest = typeof planId === "string" ? planId.replace(/^sha256:/, "") : "";
  assert.match(digest, /^[a-f0-9]{64}$/, `migration apply must return an exact plan digest: ${JSON.stringify(response.value)}`);
  const filename = path.join(root, ".monoatlas/changes", `${digest}.json`);
  if (required) assert.ok(fs.existsSync(filename), `the exact applied plan record must exist at ${filename}`);
  fs.rmSync(filename, { force: true });
  return filename;
}

async function verifyMigrationCommand({ testing, cli, command, run, root, config, parseYaml, writeJson }) {
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const guidePath = path.join(root, ".monoatlas/AGENTS.md");
  const originalConfig = fs.readFileSync(configPath);
  const sourcePath = path.join(root, "scripts/identity.js");
  const originalSource = fs.readFileSync(sourcePath);
  const testPath = path.join(root, "tests/scripts/identity.unit.test.mjs");
  const originalTest = fs.readFileSync(testPath);
  const guideExisted = fs.existsSync(guidePath);
  const originalGuide = guideExisted ? fs.readFileSync(guidePath) : null;
  try {
    const initialized = run(process.execPath, [cli, "init", "--no-install-scripts"], root, [0]);
    assert.match(initialized.stdout, /Repository checks|matlas|guide/i);
    assert.deepEqual(fs.readFileSync(configPath), originalConfig, "init must not change authored migration inputs");
    const initialGuide = fs.readFileSync(guidePath);
    git(root, ["init", "--quiet"]);
    git(root, ["config", "user.name", "MonoAtlas acceptance"]);
    git(root, ["config", "user.email", "acceptance@monoatlas.invalid"]);
    git(root, ["add", "--all"]);
    git(root, ["commit", "--quiet", "-m", "consumer migration baseline"]);

    const preview = command(cli, ["tests", "migrate"], [0], root);
    assert.equal(preview.value.ok, true, `preserve preview must be reviewable: ${JSON.stringify(preview.value)}`);
    assert.equal(preview.value.application, null, "migration defaults to a plan without writing files");
    assert.equal(preview.value.migration.sourceApiVersion, "monoatlas.testing-system/v1");
    assert.equal(preview.value.migration.target.apiVersion, "monoatlas.testing-system/v3");
    assert.deepEqual(fs.readFileSync(configPath), originalConfig, "preview must not change configuration bytes");

    const recommended = command(cli, ["tests", "migrate", "--profile", "recommended"], [0], root);
    assert.equal(recommended.value.migration.target.vitestPolicy, null,
      "recommended migration must not introduce a Vitest profile when the consumer declares no Vitest suite");
    assert.ok(!recommended.value.migration.activation.newlyActivatedRuleIds.includes("TEST-050"),
      "a no-Vitest consumer must not gain Vitest profile rules in its migration preview");
    assert.deepEqual(fs.readFileSync(configPath), originalConfig, "recommended preview must remain read-only");

    const conflictingConfig = structuredClone(config);
    conflictingConfig.testingSystem.suites.push(structuredClone(conflictingConfig.testingSystem.suites[0]));
    writeJson(root, ".monoatlas/config.yaml", conflictingConfig);
    const conflictingBytes = fs.readFileSync(configPath);
    const conflict = command(cli, ["tests", "migrate", "--apply"], [2], root);
    assert.equal(conflict.value.ok, false, "migration must reject a conflicting declaration before writing");
    assert.deepEqual(fs.readFileSync(configPath), conflictingBytes, "a rejected migration must preserve its input bytes");
    fs.writeFileSync(configPath, originalConfig);

    const renamedGateConfig = structuredClone(config);
    renamedGateConfig.testingSystem.gates[0].id = "ci-v3";
    writeJson(root, ".monoatlas/config.yaml", renamedGateConfig);

    const applied = command(cli, ["tests", "migrate", "--profile", "preserve", "--apply"], [0], root);
    assert.equal(applied.value.ok, true, `preserve migration must apply cleanly: ${JSON.stringify(applied.value)}`);
    const migratedConfig = parseYaml(fs.readFileSync(configPath, "utf8"));
    assert.equal(migratedConfig.testingSystem.apiVersion, "monoatlas.testing-system/v3");
    assert.equal(migratedConfig.testingSystem.gates[0].id, "ci-v3");
    assert.equal(migratedConfig.testingSystem.vitestPolicy, null);
    assert.ok(migratedConfig.testingSystem.suites.every(({ executionPolicy }) => executionPolicy === null),
      "apply must materialize explicit null policies without activating new checks");
    assert.match(fs.readFileSync(guidePath, "utf8"), /--gate ci-v3/,
      "migration apply must refresh the generated instruction block from the current gate declaration");
    assert.match(fs.readFileSync(guidePath, "utf8"), /--gate ci-v3[\s\S]*tests verify --gate ci-v3/,
      "generated instructions must show run and verify commands for the renamed gate");
    const guideRun = command(cli, ["tests", "run", "--gate", "ci-v3"], [0], root);
    assert.ok(guideRun.value.ok === true || guideRun.value.passed === true || guideRun.value.status === "passed",
      `the refreshed guide's gate command must run in the installed consumer: ${JSON.stringify(guideRun.value)}`);
    fs.writeFileSync(testPath, `${originalTest}\ntest("keeps the identity stable after migration", () => assert.equal(identity, "migration-consumer"));\n`);
    fs.writeFileSync(sourcePath, 'export const identity = "regressed";\n');
    const red = command(cli, ["tests", "run", "--gate", "ci-v3"], [1], root);
    assert.ok(red.value.ok === false || red.value.passed === false || red.value.status === "failed",
      `the regression must fail through the installed gate: ${JSON.stringify(red.value)}`);
    fs.writeFileSync(sourcePath, originalSource);
    const green = command(cli, ["tests", "run", "--gate", "ci-v3"], [0], root);
    assert.ok(green.value.ok === true || green.value.passed === true || green.value.status === "passed",
      `the repaired consumer must pass through the installed gate: ${JSON.stringify(green.value)}`);
    const verified = command(cli, ["tests", "verify", "--gate", "ci-v3"], [0], root);
    assert.ok(verified.value.ok === true || verified.value.passed === true || verified.value.status === "passed",
      `the repaired run must verify through the installed gate: ${JSON.stringify(verified.value)}`);
    const repeat = command(cli, ["tests", "migrate", "--profile", "preserve", "--apply"], [0], root);
    assert.equal(repeat.value.ok, true, "reapplying a completed migration must be safe");
    assert.deepEqual(parseYaml(fs.readFileSync(configPath, "utf8")), migratedConfig,
      "reapplying migration must not introduce further configuration differences");
    for (const filename of new Set([removeAppliedPlanRecord(root, applied, true), removeAppliedPlanRecord(root, repeat)].filter(Boolean))) {
      assert.equal(fs.existsSync(filename), false, "the migration plan record must be removed after the exact rollback");
    }

    git(root, ["checkout", "--", ".monoatlas/config.yaml", ".monoatlas/AGENTS.md"]);
    fs.writeFileSync(testPath, originalTest);
    assert.deepEqual(fs.readFileSync(configPath), originalConfig, "VCS rollback must restore the exact pre-migration configuration");
    assert.deepEqual(fs.readFileSync(guidePath), initialGuide, "VCS rollback must restore the exact pre-migration guide");
    assert.equal(git(root, ["status", "--porcelain", "--untracked-files=all"]), "",
      "migration rollback and regression repair must leave the consumer git-clean");
    const restored = await testing.inspectTestingSystem({ root, config });
    assert.notEqual(restored.status, "configuration-error", "rollback must restore a readable v1 consumer");
    return { status: "passed", preview: preview.value.status, recommendedRules: recommended.value.migration.activation.newlyActivatedRuleIds,
      apply: applied.value.status, gateRegression: { red: red.value.status, green: green.value.status, verified: verified.value.status },
      repeat: repeat.value.status, rollback: "git checkout restored config and guide" };
  } finally {
    fs.writeFileSync(configPath, originalConfig);
    fs.writeFileSync(sourcePath, originalSource);
    fs.writeFileSync(testPath, originalTest);
    if (guideExisted) fs.writeFileSync(guidePath, originalGuide);
    else fs.rmSync(guidePath, { force: true });
    fs.rmSync(path.join(root, ".git"), { recursive: true, force: true });
  }
}

/** Exercise v3 static policy through the packed analyzer and CLI installed by testing-system.mjs. */
export async function verifyTestingSystemV3({ testing, architecture, cli, command, run, root, config, parseYaml, writeJson, write }) {
  assert.equal(typeof testing?.inspectTestingSystem, "function");
  assert.equal(typeof architecture?.proposeTestingSystemMigration, "function");
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const originalConfig = fs.readFileSync(configPath);
  let originalRuntimeConfig = null;
  const originalWorkerBudget = process.env.MONOATLAS_TEST_WORKERS;
  const staticOnly = process.env.MONOATLAS_TESTING_SYSTEM_STATIC_ONLY === "1";
  const v3 = structuredClone(config);
  v3.testingSystem.apiVersion = "monoatlas.testing-system/v3";
  v3.testingSystem.vitestPolicy = structuredClone(profile);
  for (const suite of v3.testingSystem.suites) {
    suite.executionPolicy = suite.runner === "vitest"
      ? { environmentProof: "project", maxWorkers: 2, maxConcurrency: 2, budget: null }
      : suite.runner === "external"
        ? null
        : { environmentProof: "none", maxWorkers: 2, maxConcurrency: null, budget: null };
  }
  v3.testingSystem.gates = [{ id: "v3-execution-policy", scopeOwners: ["application:storefront"],
    requiredSuites: [{ suite: "client-unit", variants: ["node"] }], requiredCapabilities: [],
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }];
  let migrationEvidence = null;
  let migrationRoot = null;
  let migrationConfig = null;
  if (!staticOnly) {
  migrationRoot = path.join(path.dirname(root), "migration-command-consumer");
  fs.mkdirSync(migrationRoot, { recursive: true });
  migrationConfig = structuredClone(config);
  migrationConfig.workspaces = {};
  migrationConfig.applications = {};
  migrationConfig.packages = {};
  migrationConfig.unmanaged = {};
  migrationConfig.technical = {};
  migrationConfig.testingSystem = {
    apiVersion: "monoatlas.testing-system/v1",
    convention: "owner-mirror/v1",
    owners: [{ owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null }],
    suites: [{ id: "repository-unit", owner: "repository", kind: "unit", runner: "node-test",
      runnerVersion: process.version.slice(1), bridgeVersion: null, cwd: ".", config: null,
      files: { include: ["tests/scripts/**/*.unit.test.mjs"], exclude: [] }, timeoutMs: 120000, environment: "node",
      participants: [], variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }],
      prerequisites: [], coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
      command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"] }],
    gates: [{ id: "required-tests", scopeOwners: ["repository"], requiredSuites: [{ suite: "repository-unit", variants: ["node"] }],
      requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
    requirements: [], quarantine: [], deviations: [],
  };
  writeJson(migrationRoot, "package.json", {
    name: "monoatlas-migration-command-consumer", version: "1.0.0", private: true, type: "module",
  });
  fs.symlinkSync(path.join(root, "node_modules"), path.join(migrationRoot, "node_modules"), "junction");
  writeJson(migrationRoot, ".monoatlas/config.yaml", migrationConfig);
  write(migrationRoot, "scripts/identity.js", 'export const identity = "migration-consumer";\n');
  write(migrationRoot, "tests/scripts/identity.unit.test.mjs",
    'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { identity } from "../../scripts/identity.js";\ntest("consumer baseline", () => assert.equal(identity, "migration-consumer"));\n');
  const preserveV1 = architecture.proposeTestingSystemMigration(config.testingSystem, "preserve");
  assert.equal(preserveV1.target.apiVersion, v3.testingSystem.apiVersion);
  assert.equal(preserveV1.target.vitestPolicy, null, "preserve must not activate a new Vitest profile during v1 migration");
  assert.ok(preserveV1.target.suites.every(({ executionPolicy }) => executionPolicy === null),
    "preserve migration must make v3 execution choices explicit as null");
  assert.deepEqual(preserveV1.activation.newlyActivatedRuleIds, [], "preserve migration must not silently activate new checks");
  assert.deepEqual(architecture.proposeTestingSystemMigration(config.testingSystem, "preserve"), preserveV1,
    "migration preview must be deterministic and repeatable");
  const v2WithProfile = structuredClone(config.testingSystem);
  v2WithProfile.apiVersion = "monoatlas.testing-system/v2";
  v2WithProfile.vitestPolicy = structuredClone(profile);
  const preserveV2 = architecture.proposeTestingSystemMigration(v2WithProfile, "preserve");
  assert.deepEqual(preserveV2.target.vitestPolicy, v2WithProfile.vitestPolicy,
    "v2 profile settings must survive a behavior-preserving migration");
  assert.ok(preserveV2.target.suites.every(({ executionPolicy }) => executionPolicy === null));
  const v2Null = structuredClone(v2WithProfile);
  v2Null.vitestPolicy = null;
  const preserveV2Null = architecture.proposeTestingSystemMigration(v2Null, "preserve");
  assert.equal(preserveV2Null.target.vitestPolicy, null, "explicit v2 null must remain null after migration");
  const noVitest = structuredClone(config.testingSystem);
  noVitest.suites = noVitest.suites.filter(({ runner }) => runner !== "vitest");
  for (const gate of noVitest.gates) gate.requiredSuites = gate.requiredSuites.filter(({ suite }) => noVitest.suites.some(({ id }) => id === suite));
  const recommendedNoVitest = architecture.proposeTestingSystemMigration(noVitest, "recommended");
  assert.equal(recommendedNoVitest.target.vitestPolicy, null,
    "recommended migration must not introduce a Vitest profile when the consumer declares no Vitest suite");
  assert.equal(recommendedNoVitest.activation.vitestSuites.length, 0);
  assert.throws(() => architecture.proposeTestingSystemMigration({ ...config.testingSystem,
    suites: [config.testingSystem.suites[0], config.testingSystem.suites[0]] }, "preserve"),
  "migration must reject a conflicting duplicate suite declaration");
  const recommendedV1 = architecture.proposeTestingSystemMigration(config.testingSystem, "recommended");
  assert.ok(recommendedV1.activation.newlyActivatedRuleIds.includes("TEST-050"),
    "recommended migration must list newly activated profile checks before a write");
  assert.notDeepEqual(recommendedV1.target, preserveV1.target,
    "enabling recommended settings must remain an explicit choice separate from preserve");
    migrationEvidence = { preserveV1, preserveV2, preserveV2Null, recommendedV1 };
  }
  try {
    if (!staticOnly) migrationEvidence.command = await verifyMigrationCommand({ testing, cli, command, run,
      root: migrationRoot, config: migrationConfig, parseYaml, write, writeJson });
    write(root, STATIC_FILE, concurrentSource);
    write(root, SEQUENTIAL_FILE, sequentialSource);
    write(root, OUTSIDE_FILE, concurrentSource);
    write(root, DOM_FILE, domSource);
    write(root, QUALITY_FILE, qualitySource);
    const analyze = (flag, baseConfig) => {
      const files = ["package.json", "services/api/package.json", ".monoatlas/tsconfig.json", ".monoatlas/analysis.ts", ".monoatlas/config.yaml"];
      const originals = files.map((relative) => {
        const filename = path.join(root, relative);
        return { filename, contents: fs.existsSync(filename) ? fs.readFileSync(filename) : null };
      });
      try {
        const packageManifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
        packageManifest.workspaces = [...new Set([...(Array.isArray(packageManifest.workspaces) ? packageManifest.workspaces : []),
          "apps/storefront", "services/api"])];
        writeJson(root, "package.json", packageManifest);
        writeJson(root, "services/api/package.json", {
          name: "@fixture/api", version: "1.0.0", private: true, type: "module",
        });
        write(root, ".monoatlas/analysis.ts", "export {};\n");
        writeJson(root, ".monoatlas/tsconfig.json", { compilerOptions: {
          noEmit: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true,
        }, files: ["analysis.ts"] });
        const analysisConfig = structuredClone(baseConfig);
        analysisConfig.tooling.typescript.manifest = [...new Set([...(Array.isArray(analysisConfig.tooling.typescript.manifest)
          ? analysisConfig.tooling.typescript.manifest : []), ".monoatlas/analysis.ts"])];
        writeJson(root, ".monoatlas/config.yaml", analysisConfig);
        const analysisCache = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-v3-analysis-cache-"));
        try {
          const result = run(process.execPath, [cli, "check", flag, "--workers", "1", "--memory-budget", "2048",
            "--analysis-cache", analysisCache, "--format", "json", "--full"], root, [0, 1, 3]);
          try { return JSON.parse(result.stdout); }
          catch (error) { throw new Error(`Expected JSON for check ${flag}: ${result.stdout}\n${result.stderr}`, { cause: error }); }
        } finally { fs.rmSync(analysisCache, { recursive: true, force: true }); }
      } finally {
        for (const { filename, contents } of originals) {
          if (contents === null) fs.rmSync(filename, { force: true });
          else fs.writeFileSync(filename, contents);
        }
      }
    };
    const v016RecordsAtStaticFile = (report) => (report.execution?.records ?? []).filter((entry) =>
      entry.ruleId === "VITEST-016" && entry.scope?.paths?.includes(STATIC_FILE));
    const v2 = structuredClone(config);
    v2.testingSystem.apiVersion = "monoatlas.testing-system/v2";
    v2.testingSystem.vitestPolicy = structuredClone(profile);
    const v2Analysis = analyze("--checks-only", v2);
    const stateRules = ["TEST-050", "TEST-051", "TEST-052"];
    assert.equal(v2Analysis.configuration?.status, "resolved",
      `v2 activation comparison requires a resolved consumer configuration: ${JSON.stringify(v2Analysis.configuration)}`);
    assert.equal(v2Analysis.errors?.length, 0,
      `v2 analysis must complete before interpreting evidence: ${JSON.stringify(v2Analysis.errors)}`);
    assert.equal(v2Analysis.freshness?.status, "current",
      `v2 activation comparison requires current observed inputs: ${JSON.stringify(v2Analysis.freshness)}`);
    assert.ok(v016RecordsAtStaticFile(v2Analysis).some(({ executor, status }) => executor.provider === "oxlint" && status === "completed"),
      `the v2 consumer must retain its selected-file Vitest baseline check: ${JSON.stringify(v016RecordsAtStaticFile(v2Analysis))}`);
    assert.equal(v2Analysis.diagnostics.some(({ ruleId }) => stateRules.includes(ruleId)), false,
      `v2 must not activate v3 static requirements at ${STATIC_FILE}: ${JSON.stringify(v2Analysis.diagnostics)}`);
    assert.equal((v2Analysis.execution?.records ?? []).some((entry) => stateRules.includes(entry.ruleId) &&
      entry.scope?.paths?.includes(STATIC_FILE)), false,
    `v2 must not publish v3 requirement evidence for ${STATIC_FILE}`);
    const apiInspection = await testing.inspectTestingSystem({ root, config: v3 });
    assert.notEqual(apiInspection.status, "configuration-error", JSON.stringify(apiInspection.errors ?? apiInspection));
    assert.equal(apiInspection.static.execution?.status, "not-run", "static v3 inspection must not invoke a runner");

    writeJson(root, ".monoatlas/config.yaml", v3);
    const inspection = command(cli, ["tests", "inspect"], [0, 1, 3]);
    const sourceFindings = diagnosticsAt(inspection.value, STATIC_FILE);
    const expected = [...stateRules, "VITEST-040"];
    const v3Analysis = analyze("--checks-only", v3);
    assert.equal(v3Analysis.configuration?.status, "resolved",
      `v3 evidence comparison requires a resolved consumer configuration: ${JSON.stringify(v3Analysis.configuration)}`);
    assert.equal(v3Analysis.errors?.length, 0,
      `v3 analysis must complete before interpreting evidence: ${JSON.stringify(v3Analysis.errors)}`);
    assert.equal(v3Analysis.freshness?.status, "current",
      `v3 evidence comparison requires current observed inputs: ${JSON.stringify(v3Analysis.freshness)}`);
    for (const id of stateRules) {
      assert.ok(v3Analysis.execution?.records?.some((entry) => entry.ruleId === id &&
        entry.status === "completed" && entry.scope?.coverage === "observed" && entry.scope.paths.includes(STATIC_FILE)),
      `v3 check must publish observed execution evidence for ${id} at ${STATIC_FILE}: ${JSON.stringify(v3Analysis.execution?.records)}`);
      assert.ok(v3Analysis.diagnostics.some(({ ruleId, location }) => ruleId === id && location?.file === STATIC_FILE),
        `v3 check must publish the recognized concurrent test violation for ${id}`);
      assert.equal(v3Analysis.diagnostics.some(({ ruleId, location }) => ruleId === id && location?.file === SEQUENTIAL_FILE), false,
        `v3 check must accept the sequential test for ${id}`);
    }
    assert.equal(v3Analysis.execution?.records?.some((entry) => stateRules.includes(entry.ruleId) &&
      entry.scope?.paths?.includes(OUTSIDE_FILE)), false,
    `a file outside the declared Vitest selector must not receive v3 static execution evidence: ${OUTSIDE_FILE}`);
    const controlledV3 = structuredClone(v3);
    controlledV3.tooling.rules["TEST-050"] = { enabled: false, severity: null, options: {}, exceptions: [] };
    controlledV3.tooling.rules["TEST-051"] = { enabled: true, severity: null, options: {}, exceptions: [STATIC_FILE] };
    writeJson(root, ".monoatlas/config.yaml", controlledV3);
    const controlledInspection = command(cli, ["tests", "inspect"], [0, 1, 3]);
    const controlledFindings = diagnosticsAt(controlledInspection.value, STATIC_FILE);
    const controlledAnalysis = analyze("--checks-only", controlledV3);
    assert.equal(controlledAnalysis.configuration?.status, "resolved");
    assert.equal(controlledAnalysis.errors?.length, 0,
      `controlled v3 analysis must complete before interpreting statuses: ${JSON.stringify(controlledAnalysis.errors)}`);
    assert.equal(controlledAnalysis.freshness?.status, "current");
    assert.equal(controlledFindings.some(({ ruleId }) => ruleId === "TEST-050"), false,
      "the explicit disable must suppress TEST-050 for the selected file");
    assert.equal(controlledFindings.some(({ ruleId }) => ruleId === "TEST-051"), false,
      "the exact file exception must suppress TEST-051 for the selected file");
    assert.ok(controlledFindings.some(({ ruleId }) => ruleId === "TEST-052"),
      "the control changes for TEST-050 and TEST-051 must not suppress the sibling requirement");
    const controlledRecords = controlledAnalysis.execution?.records ?? [];
    const recordAt = (ruleId) => controlledRecords.find((entry) => entry.ruleId === ruleId && entry.scope?.paths?.includes(STATIC_FILE));
    assert.equal(recordAt("TEST-050")?.status, "disabled",
      `the disabled requirement must remain visible as control state in execution evidence: ${JSON.stringify(recordAt("TEST-050"))}`);
    assert.equal(recordAt("TEST-051")?.status, "excepted",
      `the exact exception must remain visible in execution evidence: ${JSON.stringify(recordAt("TEST-051"))}`);
    assert.equal(recordAt("TEST-050")?.scope?.coverage, "unknown");
    assert.equal(recordAt("TEST-051")?.scope?.coverage, "unknown");
    assert.equal(controlledAnalysis.diagnostics.some(({ ruleId, location }) =>
      ["TEST-050", "TEST-051"].includes(ruleId) && location?.file === STATIC_FILE), false);
    assert.equal(recordAt("TEST-052")?.status, "completed",
      `the sibling requirement must still execute after the neighboring controls: ${JSON.stringify(recordAt("TEST-052"))}`);
    assert.equal(recordAt("TEST-052")?.scope?.coverage, "observed");
    assert.ok(controlledAnalysis.diagnostics.some(({ ruleId, location }) => ruleId === "TEST-052" && location?.file === STATIC_FILE),
      "the active sibling violation must remain in the public report");
    writeJson(root, ".monoatlas/config.yaml", v3);
    const checksOnlyRecords = v016RecordsAtStaticFile(v3Analysis);
    const eslintOnlyAnalysis = analyze("--eslint-only", v3);
    assert.equal(eslintOnlyAnalysis.configuration?.status, "resolved");
    assert.equal(eslintOnlyAnalysis.errors?.length, 0,
      `eslint-only analysis must complete before interpreting records: ${JSON.stringify(eslintOnlyAnalysis.errors)}`);
    assert.equal(eslintOnlyAnalysis.freshness?.status, "current");
    const eslintOnlyRecords = v016RecordsAtStaticFile(eslintOnlyAnalysis);
    const checksOnlyProviders = checksOnlyRecords.map(({ executor }) => executor.provider);
    assert.ok(checksOnlyProviders.includes("oxlint"),
      `checks-only must retain the native Oxlint VITEST-016 evidence on ${STATIC_FILE}: ${JSON.stringify(checksOnlyRecords)}`);
    // Baseline discrepancy: stage selection says the ESLint plugin is excluded here
    // and selected for --eslint-only, but public analysis records currently show the reverse.
    assert.ok(checksOnlyProviders.includes("@vitest/eslint-plugin"),
      `the known baseline flag discrepancy should remain visible in actual records: ${JSON.stringify(checksOnlyRecords)}`);
    assert.equal(eslintOnlyRecords.length, 0,
      `the known baseline flag discrepancy should remain visible for --eslint-only: ${JSON.stringify(eslintOnlyRecords)}`);
    for (const id of stateRules) {
      assert.ok(sourceFindings.some(({ ruleId }) => ruleId === id),
        `installed v3 inspection must report ${id} at the controlled concurrent source: ${JSON.stringify(sourceFindings)}`);
    }
    for (const id of ["TEST-050", "TEST-051", "TEST-052"]) {
      const finding = sourceFindings.find((entry) => entry.ruleId === id);
      assert.equal(finding.severity, "error", `${id} must be an error for directly recognized concurrent mutations`);
      assert.match(finding.message ?? finding.reason ?? "", /concurrent|process|global|timer|working directory/i,
        `${id} should explain the recognized process-wide effect and repair`);
    }
    const quality = diagnosticsAt(inspection.value, QUALITY_FILE);
    for (const id of ["VITEST-001", "VITEST-016", "VITEST-040"]) {
      assert.ok(quality.some(({ ruleId }) => ruleId === id),
        `the installed Vitest consumer must report ${id} with a direct negative control: ${JSON.stringify(quality)}`);
    }
    assert.equal(quality.find(({ ruleId }) => ruleId === "VITEST-040")?.severity, "warning",
      "the hoisted Vitest API placement rule remains a warning in the v3 profile");

    const sequentialFindings = diagnosticsAt(inspection.value, SEQUENTIAL_FILE);
    assert.equal(sequentialFindings.some(({ ruleId }) => ["TEST-050", "TEST-051", "TEST-052"].includes(ruleId)), false,
      "the concurrent-state checks must not report the same direct mutations in a sequential case");

    if (staticOnly) return { id: "installed-v3-static-policy-and-hoisted-api-rules", status: "passed",
      rules: expected, controls: { directConcurrentMutation: "error", hoistedApi: "warning", sequentialControl: "clear" } };

    const suite = v3.testingSystem.suites.find(({ id }) => id === "client-unit");
    suite.files.include = ["apps/storefront/tests/src/features/orders/total.unit.test.js"];
    suite.files.exclude = [];
    suite.executionPolicy = { environmentProof: "project", maxWorkers: 2, maxConcurrency: 3, budget: null };
    const runtimeConfig = "apps/storefront/vitest.config.js";
    originalRuntimeConfig = fs.readFileSync(path.join(root, runtimeConfig), "utf8");
    const requestedAboveCaps = originalRuntimeConfig.replace("test: { environment:",
      "test: { maxWorkers: 6, maxConcurrency: 5, environment:");
    assert.notEqual(requestedAboveCaps, originalRuntimeConfig, "the fixture config must expose over-cap requested Vitest settings");
    fs.writeFileSync(path.join(root, runtimeConfig), requestedAboveCaps);
    writeJson(root, ".monoatlas/config.yaml", v3);
    fs.rmSync(path.join(root, ".monoatlas/testing-evidence"), { recursive: true, force: true });
    process.env.MONOATLAS_TEST_WORKERS = "6";
    const runtimeCommand = command(cli, ["tests", "run", "--suite", suite.id, "--variant", "node"], [0], root,
      { MONOATLAS_TEST_WORKERS: "6" });
    const runtimeReport = runtimeCommand.value;
    const passed = runtimeReport.ok === true || runtimeReport.passed === true || runtimeReport.status === "passed";
    assert.ok(passed, `the installed v3 runner must clamp requested settings to policy: ${JSON.stringify(runtimeReport)}`);
    const runReceipt = runtimeReport.runs?.find(({ suiteId }) => suiteId === suite.id) ?? runtimeReport.runs?.[0];
    const budget = runReceipt?.executionBudget;
    assert.ok(budget, `the installed run must retain its resolved and applied worker limits: ${JSON.stringify(runReceipt)}`);
    assert.equal(budget.decision?.limits?.policy, 2);
    assert.equal(budget.decision?.limits?.user, 6);
    assert.equal(budget.applied?.maxWorkers, 2, "TEST-054 must execute at the lower declared worker cap");
    assert.equal(budget.decision?.maxConcurrency, 3);
    assert.equal(budget.applied?.maxConcurrency, 3, "TEST-055 must execute at the declared concurrency cap");
    const executionProfile = runReceipt.executionProfile ?? runReceipt.executionProfiles?.[0];
    assert.ok(executionProfile?.environment, `TEST-053 requires observed environment data: ${JSON.stringify(runReceipt)}`);
    assert.equal(executionProfile.environment.declared, "node");
    assert.equal(executionProfile.environment.project?.value, "node");
    for (const id of ["TEST-053", "TEST-054", "TEST-055"]) {
      const finding = executionFinding(runtimeReport, id);
      assert.ok(["passed", "observed"].includes(finding.status),
        `${id} must be confirmed by this current installed run: ${JSON.stringify(finding)}`);
    }

    const parallelSuites = [suite.id, suite.id, "server-unit"];
    const parallelRoots = parallelSuites.map((suiteId, index) => {
      const copyRoot = path.join(path.dirname(root), `parallel-consumer-${index + 1}`);
      fs.cpSync(root, copyRoot, { recursive: true, filter: (source) => {
        const relative = path.relative(root, source);
        return !relative.split(path.sep).includes("node_modules");
      } });
      fs.cpSync(path.join(root, "node_modules"), path.join(copyRoot, "node_modules"),
        { recursive: true, verbatimSymlinks: true });
      return { root: copyRoot, suiteId,
        sourceBefore: fs.readFileSync(path.join(copyRoot, "apps/storefront/tests/src/features/orders/total.unit.test.js"), "utf8") };
    });
    const parallelRuns = await Promise.all(parallelRoots.map(({ root: copyRoot, suiteId }) =>
      concurrentCommand(cli, ["tests", "run", "--suite", suiteId, "--variant", "node"], copyRoot, { MONOATLAS_TEST_WORKERS: "6" })));
    const parallelReceipts = parallelRuns.map((report, index) => report.runs?.find(({ suiteId }) => suiteId === parallelRoots[index].suiteId) ?? report.runs?.[0]);
    assert.ok(parallelRuns.every((report) => report.ok === true || report.passed === true || report.status === "passed"),
      `two copies of one suite and another suite must pass concurrently: ${JSON.stringify(parallelRuns.map(({ status, errors }) => ({ status, errors })))}`);
    assert.ok(parallelReceipts.every((entry, index) => entry?.runId &&
      (entry.suiteId ?? entry.scope?.suiteId) === parallelRoots[index].suiteId &&
      entry.executionBudget?.applied?.maxWorkers === 2),
    `each parallel consumer must keep its own bounded receipt: ${JSON.stringify(parallelReceipts)}`);
    assert.equal(new Set(parallelReceipts.map(({ runId }) => runId)).size, parallelReceipts.length,
      "concurrent runs need distinct evidence identities");
    const evidenceDirectories = parallelRoots.map(({ root: copyRoot }) => path.join(os.tmpdir(), "monoatlas-test-evidence",
      createHash("sha256").update(fs.realpathSync(copyRoot)).digest("hex")));
    assert.ok(evidenceDirectories.every((directory) => fs.existsSync(directory)), "each consumer copy must write its isolated evidence directory");
    assert.equal(new Set(evidenceDirectories.map((directory) => path.resolve(directory))).size, parallelRoots.length,
      "parallel consumers must not share run and coverage artifact roots");
    const coverageFiles = parallelReceipts.slice(0, 2).map(({ coverage }) => coverage?.files ?? []);
    assert.ok(coverageFiles.every((files) => files.length > 0),
      `parallel Vitest receipts must retain coverage files: ${JSON.stringify(coverageFiles)}`);
    const coveragePaths = coverageFiles.map((files) => files.map((file) =>
      typeof file === "string" ? file : file.path));
    assert.ok(coveragePaths.every((files) => files.every((filename) =>
      typeof filename === "string" && (filename.startsWith("apps/storefront/src/") || filename.startsWith("src/")))),
    `parallel coverage scopes must match the declared storefront source include: ${JSON.stringify(coveragePaths)}`);
    assert.ok(parallelRoots.every(({ root: copyRoot }) => fs.readFileSync(path.join(copyRoot, ".monoatlas/config.yaml"), "utf8")
      .includes("v3-execution-policy")), "parallel runs must not mutate their declared inputs");
    assert.ok(parallelRoots.every(({ root: copyRoot, sourceBefore }) =>
      fs.readFileSync(path.join(copyRoot, "apps/storefront/tests/src/features/orders/total.unit.test.js"), "utf8") === sourceBefore),
    "parallel suite execution must not modify test source files");

    const verifyEvidence = async (runs) => testing.verifyTestingEvidence({ root, gate: "v3-execution-policy",
      evidence: runs, verifyImported: async () => true });
    const missingWorkerProof = structuredClone(runtimeReport.runs);
    const missingReceipt = missingWorkerProof.find(({ suiteId }) => suiteId === suite.id) ?? missingWorkerProof[0];
    missingReceipt.executionBudget.applied.maxWorkers = null;
    const missingVerification = await verifyEvidence(missingWorkerProof);
    assert.equal(executionFinding(missingVerification, "TEST-054").status, "unavailable",
      "a declared-only worker cap without applied run evidence cannot satisfy TEST-054");
    const overCapProof = structuredClone(runtimeReport.runs);
    const overCapReceipt = overCapProof.find(({ suiteId }) => suiteId === suite.id) ?? overCapProof[0];
    overCapReceipt.executionBudget.applied.maxWorkers = 3;
    const overCapVerification = await verifyEvidence(overCapProof);
    assert.equal(executionFinding(overCapVerification, "TEST-054").status, "violation",
      "a trusted receipt above the declared worker cap must fail TEST-054");
    overCapReceipt.executionBudget.applied.maxWorkers = 2;
    overCapReceipt.executionBudget.applied.maxConcurrency = 4;
    const concurrencyVerification = await verifyEvidence(overCapProof);
    assert.equal(executionFinding(concurrencyVerification, "TEST-055").status, "violation",
      "a trusted receipt above the declared case-concurrency cap must fail TEST-055");
    const environmentMismatchProof = structuredClone(runtimeReport.runs);
    const environmentReceipt = environmentMismatchProof.find(({ suiteId }) => suiteId === suite.id) ?? environmentMismatchProof[0];
    for (const environmentProfile of [environmentReceipt.executionProfile, ...(environmentReceipt.executionProfiles ?? [])].filter(Boolean)) {
      environmentProfile.environment.project.value = "jsdom";
    }
    const environmentMismatch = await verifyEvidence(environmentMismatchProof);
    assert.equal(executionFinding(environmentMismatch, "TEST-053").status, "violation",
      "a trusted project environment mismatch must fail TEST-053");
    const jsdomConfig = structuredClone(v3);
    const jsdomSuite = jsdomConfig.testingSystem.suites.find(({ id }) => id === suite.id);
    jsdomSuite.environment = "jsdom";
    jsdomSuite.files.include = [DOM_FILE];
    jsdomSuite.executionPolicy.environmentProof = "module";
    writeJson(root, ".monoatlas/config.yaml", jsdomConfig);
    fs.rmSync(path.join(root, ".monoatlas/testing-evidence"), { recursive: true, force: true });
    const jsdomRun = command(cli, ["tests", "run", "--suite", suite.id, "--variant", "node"], [0], root,
      { MONOATLAS_TEST_WORKERS: "6" });
    const jsdomReceipt = jsdomRun.value.runs?.find(({ suiteId }) => suiteId === suite.id) ?? jsdomRun.value.runs?.[0];
    const jsdomProfile = jsdomReceipt?.executionProfile ?? jsdomReceipt?.executionProfiles?.[0];
    const moduleEnvironment = jsdomProfile?.environment?.modules?.find(({ moduleId }) => moduleId.includes("dom.unit.test.js"));
    assert.equal(jsdomProfile?.environment?.project?.value, "node", "the Vitest project remains Node for this module override");
    assert.equal(moduleEnvironment?.environment, "jsdom", `the installed reporter must record the module environment: ${JSON.stringify(jsdomProfile?.environment)}`);
    assert.ok(["passed", "observed"].includes(executionFinding(jsdomRun.value, "TEST-053").status),
      "module-level jsdom evidence must satisfy TEST-053 for the React consumer case");
    const verifyModuleEvidence = async (runs) => testing.verifyTestingEvidence({ root, config: jsdomConfig,
      gate: "v3-execution-policy", evidence: runs, verifyImported: async () => true });
    const missingModuleProof = structuredClone(jsdomRun.value.runs);
    const moduleReceipt = missingModuleProof.find(({ suiteId }) => suiteId === suite.id) ?? missingModuleProof[0];
    for (const missingModuleProfile of [moduleReceipt.executionProfile, ...(moduleReceipt.executionProfiles ?? [])].filter(Boolean)) {
      missingModuleProfile.environment.observation = "partial";
      missingModuleProfile.environment.modules = [];
    }
    const moduleVerification = await verifyModuleEvidence(missingModuleProof);
    assert.equal(executionFinding(moduleVerification, "TEST-053").status, "unavailable",
      "module mode without per-file environment observations must remain insufficient");
    const mismatchedModuleProof = structuredClone(jsdomRun.value.runs);
    const mismatchedModuleReceipt = mismatchedModuleProof.find(({ suiteId }) => suiteId === suite.id) ?? mismatchedModuleProof[0];
    for (const mismatchedModuleProfile of [mismatchedModuleReceipt.executionProfile, ...(mismatchedModuleReceipt.executionProfiles ?? [])].filter(Boolean)) {
      const observedModule = mismatchedModuleProfile.environment.modules.find(({ moduleId }) => moduleId.includes("dom.unit.test.js"));
      observedModule.environment = "node";
    }
    const moduleMismatch = await verifyModuleEvidence(mismatchedModuleProof);
    assert.equal(executionFinding(moduleMismatch, "TEST-053").status, "violation",
      "a confirmed per-file environment mismatch must fail TEST-053");
    writeJson(root, ".monoatlas/config.yaml", v3);

    const inactive = structuredClone(v3);
    inactive.testingSystem.vitestPolicy = null;
    for (const suite of inactive.testingSystem.suites) if (suite.runner === "vitest") suite.executionPolicy = null;
    writeJson(root, ".monoatlas/config.yaml", inactive);
    const inactiveInspection = command(cli, ["tests", "inspect"], [0, 1, 3]);
    const inactiveFindings = diagnosticsAt(inactiveInspection.value, STATIC_FILE);
    assert.equal(inactiveFindings.some(({ ruleId }) => expected.includes(ruleId)), false,
      "v3 explicit null must deactivate the Vitest profile checks for the Vitest suite");

    return { id: "installed-v3-concurrent-state-and-hoisted-api-rules", status: "passed",
      positive: expected, negative: ["TEST-050", "TEST-051", "TEST-052"], inactive: expected,
      configVersion: v3.testingSystem.apiVersion,
      migration: { preserveV1: migrationEvidence.preserveV1.status, preserveV2Profile: migrationEvidence.preserveV2.status,
        preserveV2Null: migrationEvidence.preserveV2Null.status,
        recommendedNewRules: migrationEvidence.recommendedV1.activation.newlyActivatedRuleIds, command: migrationEvidence.command },
      guide: { initialGate: "required-tests", refreshedGate: "ci-v3", runnableCommand: true },
      runtime: { status: runtimeReport.status, clampedWorkers: budget.applied.maxWorkers,
        clampedConcurrency: budget.applied.maxConcurrency,
        parallelRunIds: parallelReceipts.map(({ runId }) => runId),
        evidenceChecks: ["TEST-053", "TEST-054", "TEST-055"], negativeProofs: ["missing-module-environment", "environment-mismatch",
          "missing-worker-limit", "worker-over-cap", "concurrency-over-cap"], moduleEnvironment: moduleEnvironment.environment } };
  } finally {
    fs.writeFileSync(configPath, originalConfig);
    if (originalRuntimeConfig !== null) fs.writeFileSync(path.join(root, "apps/storefront/vitest.config.js"), originalRuntimeConfig);
    if (originalWorkerBudget === undefined) delete process.env.MONOATLAS_TEST_WORKERS;
    else process.env.MONOATLAS_TEST_WORKERS = originalWorkerBudget;
    fs.rmSync(path.join(root, STATIC_FILE), { force: true });
    fs.rmSync(path.join(root, SEQUENTIAL_FILE), { force: true });
    fs.rmSync(path.join(root, OUTSIDE_FILE), { force: true });
    fs.rmSync(path.join(root, DOM_FILE), { force: true });
    fs.rmSync(path.join(root, QUALITY_FILE), { force: true });
    if (migrationRoot) fs.rmSync(migrationRoot, { recursive: true, force: true });
  }
}
