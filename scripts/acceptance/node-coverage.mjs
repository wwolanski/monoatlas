// Installed-consumer regression for Node coverage, runner fingerprints, and report selection.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { packageArchive } from "./package-archive.mjs";
import { resolvePackageManager } from "./package-manager.mjs";

const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "monoatlas-node-coverage-"));
const consumer = path.join(scratch, "consumer");
const toolHome = path.join(scratch, "external-tools");
const artifacts = path.join(scratch, "artifacts");
const keep = process.env.MONOATLAS_KEEP_NODE_COVERAGE_ACCEPTANCE === "1";
const npm = resolvePackageManager("npm");
const npmOffline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1";
const timeout = Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 600_000);
const digest = (value) => createHash("sha256").update(value).digest("hex");

function run(executable, args, cwd, accepted = [0], environment = {}) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false",
      ...(npmOffline ? { npm_config_offline: "true" } : {}), ...environment } });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}
const json = (root, relative, value) => write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
function install(root, tarballs) {
  fs.mkdirSync(root, { recursive: true });
  json(root, "package.json", { name: `node-coverage-${path.basename(root)}`, version: "1.0.0", private: true, type: "module" });
  run(npm.executable, [...npm.args, "install", "--no-audit", "--no-fund", ...(npmOffline ? ["--offline"] : []), ...tarballs], root);
}

function cliJson(cli, args, accepted = [0, 1, 2], environment = {}, cwd = consumer) {
  const command = cli === "matlas" ? "matlas" : process.execPath;
  const commandArgs = cli === "matlas" ? args : [cli, ...args];
  const result = run(command, [...commandArgs, "--format", "json", "--full"], cwd, accepted, environment);
  let value;
  try { value = JSON.parse(result.stdout); }
  catch (error) { throw new Error(`Expected JSON from matlas ${args.join(" ")}: ${result.stdout}\n${result.stderr}`, { cause: error }); }
  return { ...result, value };
}

function passed(result, label) {
  assert.ok(result.value.ok === true || result.value.passed === true || result.value.status === "passed",
    `${label} did not pass: ${JSON.stringify(result.value)}`);
}

function singleRun(result) {
  assert.equal(result.value.runs.length, 1);
  return result.value.runs[0];
}

async function configureFixture() {
  const tools = path.join(toolHome, "node_modules");
  const cli = path.join(tools, "@monoatlas/cli/bin/matlas.js");
  const analyzerManifest = path.join(tools, "@monoatlas/analyzer/package.json");
  const converterManifest = createRequire(analyzerManifest).resolve("v8-to-istanbul/package.json");
  assert.ok(fs.existsSync(cli), "external installed CLI must be available");
  assert.ok(fs.existsSync(converterManifest), "external runner-package converter must be installed");
  fs.copyFileSync(new URL("./fixtures/testing-system.mjs", import.meta.url), path.join(consumer, "fixture.mjs"));
  const { testingSystemFixture } = await import(pathToFileURL(path.join(consumer, "fixture.mjs")).href);
  const config = testingSystemFixture({ nodeVersion: process.version.slice(1) });
  config.workspaces = {};
  config.applications = {};
  config.technical = {};
  const system = config.testingSystem;
  system.owners = system.owners.filter(({ owner }) => owner === "repository");
  system.requirements = [];
  const base = system.suites.find(({ id }) => id === "repository-unit");
  const includedTests = ["tests/scripts/**/*.unit.test.mjs"];
  system.suites = [
    { ...structuredClone(base), id: "node-covered", files: { include: includedTests, exclude: [] },
      coverage: { mode: "report", metrics: ["lines", "branches", "functions", "statements"], thresholds: {},
        include: ["scripts/**/*.mjs"], exclude: [] } },
    { ...structuredClone(base), id: "node-no-coverage", files: { include: includedTests, exclude: [] },
      coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] } },
  ];
  system.gates = [{ id: "required-tests", scopeOwners: ["repository"], requiredSuites: system.suites.map(({ id }) => ({ suite: id, variants: ["node"] })),
    requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }];
  json(consumer, ".monoatlas/config.yaml", config);
  write(consumer, ".gitignore", "node_modules/\n.monoatlas/testing-evidence/\n");
  write(consumer, "scripts/value.mjs", "export function answer() { return 42; }\n");
  write(consumer, "tests/scripts/value.unit.test.mjs", 'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { answer } from "../../scripts/value.mjs";\ntest("answer", () => assert.equal(answer(), 42));\n');
  run("git", ["init", "-q"], consumer);
  run("git", ["config", "user.email", "acceptance@example.invalid"], consumer);
  run("git", ["config", "user.name", "MonoAtlas acceptance"], consumer);
  run("git", ["add", ".gitignore", ".monoatlas/config.yaml", "scripts", "tests"], consumer);
  run("git", ["-c", "commit.gpgsign=false", "commit", "-qm", "fixture"], consumer);
  write(consumer, ".monoatlas/reports/unconsumed.md", "# Unconsumed report\n");
  return { cli, analyzerManifest, converterManifest };
}

try {
  fs.mkdirSync(artifacts, { recursive: true });
  const analyzerArchive = packageArchive("analyzer", artifacts).filename;
  const cliArchive = packageArchive("cli", artifacts).filename;
  install(consumer, [analyzerArchive, cliArchive]);
  install(toolHome, [analyzerArchive, cliArchive]);
  const cliPackageManifest = JSON.parse(fs.readFileSync(path.join(toolHome, "node_modules/@monoatlas/cli/package.json"), "utf8"));
  const { cli, analyzerManifest, converterManifest } = await configureFixture();
  const originalManifest = fs.readFileSync(converterManifest, "utf8");
  const converterBefore = JSON.parse(originalManifest);
  assert.equal(typeof converterBefore.version, "string");
  assert.equal(fs.existsSync(analyzerManifest), true);

  // Both entry paths use the same installed consumer fixture: a direct external executable and PATH lookup.
  const externalCoverage = cliJson(cli, ["tests", "run", "--suite", "node-covered", "--variant", "node"]);
  passed(externalCoverage, "external CLI coverage run");
  const externalReport = singleRun(externalCoverage);
  assert.equal(externalReport.coverage?.status ?? externalReport.coverage?.state, "observed", JSON.stringify(externalReport.coverage));
  assert.ok(externalReport.coverage?.files?.length > 0, "native Node coverage must report source files");
  const fingerprint = externalReport.fingerprint ?? externalReport.observedFingerprint;
  const converterInput = fingerprint?.inputs?.find(({ path: input }) => input === "runner-package:v8-to-istanbul");
  assert.ok(converterInput, `coverage fingerprint must retain the converter as a tool input: ${JSON.stringify(fingerprint?.inputs)}`);
  assert.equal(converterInput.sha256, digest(fs.readFileSync(converterManifest)), "converter tool input must fingerprint its installed manifest bytes");

  const localCli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const localCoverage = cliJson(localCli, ["tests", "run", "--suite", "node-covered", "--variant", "node"]);
  passed(localCoverage, "local installed CLI coverage run");
  const localReport = singleRun(localCoverage);
  assert.equal(localReport.coverage?.status ?? localReport.coverage?.state, "observed", JSON.stringify(localReport.coverage));
  assert.ok(localReport.coverage?.files?.length > 0, "local installed CLI must report native Node coverage files");

  const pathRun = cliJson("matlas", ["tests", "run", "--suite", "node-no-coverage", "--variant", "node"], [0], {
    PATH: `${path.join(toolHome, "node_modules/.bin")}${path.delimiter}${process.env.PATH ?? ""}`,
  });
  passed(pathRun, "PATH CLI coverage-none run");
  const noneReport = singleRun(pathRun);
  assert.ok(!noneReport.coverage || ["not-requested", "none", "disabled", "unavailable"].includes(noneReport.coverage.status ?? noneReport.coverage.state),
    `coverage none must not invoke/report coverage: ${JSON.stringify(noneReport.coverage)}`);

  assert.ok(!noneReport.fingerprint.inputs.some(({ path }) => path === "runner-package:v8-to-istanbul"));
  const verify = () => cliJson(cli, ["tests", "verify", "--gate", "required-tests"], [0, 1, 2, 3]).value;
  const refresh = () => cliJson(cli, ["tests", "run", "--gate", "required-tests"], [0, 1, 3]).value;
  assert.equal(refresh().freshness.status, "current");
  const changedManifest = { ...converterBefore, version: `${converterBefore.version}-acceptance` };
  fs.writeFileSync(converterManifest, `${JSON.stringify(changedManifest, null, 2)}\n`);
  const stale = verify();
  assert.equal(stale.freshness.status, "stale");
  const coveredRun = stale.runs.find(({ scope }) => scope.suiteId === "node-covered");
  assert.deepEqual(coveredRun.verificationInputChanges.modified, ["runner-package:v8-to-istanbul"]);
  assert.equal(stale.runs.find(({ scope }) => scope.suiteId === "node-no-coverage").verificationInputChanges, undefined);
  fs.writeFileSync(converterManifest, originalManifest);
  assert.equal(verify().freshness.status, "current");

  const reportDirectory = path.join(consumer, ".monoatlas/reports");
  fs.mkdirSync(path.join(reportDirectory, "nested"));
  fs.renameSync(path.join(reportDirectory, "unconsumed.md"), path.join(reportDirectory, "nested/unconsumed.md"));
  const moved = verify();
  assert.equal(moved.freshness.status, "stale");
  assert.equal(moved.runs.length, 2);
  for (const { verificationInputChanges: diff } of moved.runs) {
    assert.deepEqual(diff.removed, [".monoatlas/reports/unconsumed.md"]);
    assert.deepEqual(diff.added, [".monoatlas/reports/nested/unconsumed.md"]);
    assert.deepEqual(diff.metadataFields, []);
  }
  assert.equal(refresh().freshness.status, "current");
  assert.equal(verify().freshness.status, "current");
  run("git", ["-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "revision only"], consumer);
  const committed = verify();
  assert.equal(committed.freshness.status, "stale");
  assert.deepEqual(committed.runs[0].verificationInputChanges.metadataFields, ["revision"]);

  const configPath = path.join(consumer, ".monoatlas/config.yaml");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  config.testingSystem.suites.find(({ id }) => id === "node-covered").environmentVariables = {
    MONOATLAS_ACCEPTANCE_REQUIRED: { classification: "public", required: true },
  };
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
  const preflight = cliJson(cli, ["tests", "run", "--suite", "node-covered", "--variant", "node"], [1, 2]);
  const preflightJSON = JSON.stringify(preflight.value);
  assert.ok((preflightJSON.includes("TEST_ENVIRONMENT_MISSING") || preflightJSON.includes("TEST_RUNNER_PREFLIGHT")) &&
    preflightJSON.includes("MONOATLAS_ACCEPTANCE_REQUIRED"),
    `missing required process environment value must be reported as runner preflight evidence: ${preflightJSON}`);
  const preflightGate = verify();
  const finding = preflightGate.findings.find(({ ruleId }) => ruleId === "TEST-032");
  assert.equal(finding.status, "unavailable");
  assert.match(finding.message, /runner preflight failed: TEST_ENVIRONMENT_MISSING/);
  const text = run(process.execPath, [cli, "tests", "verify", "--gate", "required-tests", "--format", "text", "--full"], consumer, [1, 2, 3]);
  assert.match(text.stdout, /TEST-032.*runner preflight failed: TEST_ENVIRONMENT_MISSING/);
  assert.doesNotMatch(text.stdout, /TEST-032.*undefined/);
  const manifest = JSON.parse(fs.readFileSync(path.join(consumer, "package.json"), "utf8"));
  manifest.dependencies["@monoatlas/cli"] = "file:../external-tools/node_modules/@monoatlas/cli";
  json(consumer, "package.json", manifest);
  const linked = cliJson(cli, ["repo"], [1, 2]).value;
  assert.ok(linked.errors.some(({ code, field }) => code === "workspace-link" && field === "package.json#dependencies.@monoatlas/cli"),
    JSON.stringify(linked.errors));

  process.stdout.write(`Installed Node coverage regression passed with @monoatlas/cli ${cliPackageManifest.version}, v8-to-istanbul ${converterBefore.version}; external, local, and PATH invocation exercised.\n`);
} finally {
  if (keep) process.stdout.write(`Scratch retained: ${scratch}\n`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
