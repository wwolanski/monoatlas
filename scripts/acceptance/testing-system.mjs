import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { execbookPilotSnapshot } from "./fixtures/execbook-pilot.mjs";
import { verifyTestingHeaderMatrix } from "./fixtures/testing-header-matrix.mjs";
import { verifyTestingStaticRuleMatrix } from "./fixtures/testing-static-rule-matrix.mjs";
import { verifyTestingEvidenceRuleMatrix } from "./fixtures/testing-evidence-rule-matrix.mjs";
import { verifyTestingBacklog } from "./fixtures/testing-backlog.mjs";
import { verifyTestingProviderExtras } from "./fixtures/testing-provider-extras.mjs";
import { resolvePackageManager } from "./package-manager.mjs";
import { inputEvidence } from "../release/input-evidence.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const fixturePath = fileURLToPath(new URL("./fixtures/testing-system.mjs", import.meta.url));
const npmManager = resolvePackageManager("npm");
const npmOffline = process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1";
const keepScratch = process.env.REPOATLAS_KEEP_TESTING_SYSTEM_ACCEPTANCE === "1";
const receiptPath = process.env.REPOATLAS_TESTING_SYSTEM_RECEIPT
  ? path.resolve(process.env.REPOATLAS_TESTING_SYSTEM_RECEIPT) : null;
const scratchRoot = assertIsolatedTemporaryRoot();
const scratch = fs.mkdtempSync(path.join(scratchRoot, "repoatlas-testing-system-"));
const consumer = path.join(scratch, "consumer");
const artifacts = path.join(scratch, "artifacts");
const commands = [];
let successful = false;
const startedAt = new Date().toISOString();
const startedClock = performance.now();
let initialInputFingerprint = null;

const digest = (value) => crypto.createHash("sha256").update(value).digest("hex");
function run(executable, args, cwd, acceptedStatuses = [0], { timeout = 600_000, env = {}, recordOutput = true } = {}) {
  const started = performance.now();
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false",
      ...(npmOffline ? { npm_config_offline: "true" } : {}), ...env },
  });
  const record = {
    executable,
    args,
    cwd: path.relative(scratch, cwd).split(path.sep).join("/") || ".",
    status: result.status,
    signal: result.signal,
    elapsedMs: Math.round(performance.now() - started),
    outputSha256: digest(`${result.stdout ?? ""}\n${result.stderr ?? ""}`),
    outputTail: recordOutput ? `${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-3000) : null,
  };
  commands.push(record);
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
  return { ...record, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function writeJson(root, relative, value) { return write(root, relative, `${JSON.stringify(value, null, 2)}\n`); }

function pack(packageName) {
  fs.mkdirSync(artifacts, { recursive: true });
  const result = run(npmManager.executable, [...npmManager.args, "pack", "--json", "--pack-destination", artifacts], path.join(repository, "packages", packageName));
  const packed = JSON.parse(result.stdout)[0];
  const filename = path.join(artifacts, packed.filename);
  assert.ok(fs.statSync(filename).isFile(), `npm pack did not create ${packed.filename}`);
  return { name: packageName, filename, sha256: digest(fs.readFileSync(filename)), size: fs.statSync(filename).size };
}

function command(cli, args, acceptedStatuses = [0], cwd = consumer) {
  const result = run(process.execPath, [cli, ...args, "--format", "json", "--full"], cwd, acceptedStatuses);
  let value;
  try { value = JSON.parse(result.stdout); }
  catch (error) { throw new Error(`Expected JSON from repoatlas tests ${args.join(" ")}: ${result.stdout}\n${result.stderr}`, { cause: error }); }
  const operation = args[1];
  const expectedApiVersions = {
    inspect: ["repoatlas.testing-inspection/v1", "repoatlas.test-operation/v1"],
    discover: ["repoatlas.test-discovery/v1", "repoatlas.test-operation/v1"],
    run: ["repoatlas.test-gate/v1", "repoatlas.test-operation/v1"],
    verify: ["repoatlas.test-gate/v1", "repoatlas.test-operation/v1"],
    import: ["repoatlas.test-import/v1", "repoatlas.test-operation/v1"],
  }[operation] ?? ["repoatlas.test-operation/v1"];
  assert.ok(expectedApiVersions.includes(value.apiVersion), `unexpected CLI response API for ${operation}: ${value.apiVersion}`);
  return { ...result, value };
}

const gates = [];
const capabilities = {};
const pilots = [];
const limitations = [
  "Consumer scenarios use isolated fixtures; the ExecBook pilot migrates a sanitized snapshot or an explicitly supplied read-only source into scratch, without changing the original repository.",
  "The implementation fingerprint uses the shared release input manifest; archived reports and backlog bookkeeping are not implementation inputs.",
  "Platform coverage in this receipt is the platform on which this script ran. Other operating systems need their own receipts.",
];

function cleanup() {
  const resourceUsage = process.resourceUsage();
  const finalInputFingerprint = inputFingerprint();
  const receipt = {
    apiVersion: "repoatlas.testing-system-acceptance/v1",
    status: successful ? "passed" : "failed",
    startedAt,
    finishedAt: new Date().toISOString(),
    elapsedMs: Math.round(performance.now() - startedClock),
    inputFingerprint: { before: initialInputFingerprint, after: finalInputFingerprint,
      unchanged: initialInputFingerprint?.sha256 === finalInputFingerprint?.sha256 },
    revision: (() => {
      const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" });
      return result.status === 0 ? result.stdout.trim() : null;
    })(),
    environment: {
      node: process.version,
      npm: spawnSync(npmManager.executable, [...npmManager.args, "--version"], { cwd: repository, encoding: "utf8" }).stdout?.trim() ?? null,
      python: process.env.REPOATLAS_PYTHON ?? null,
      dotnet: process.env.REPOATLAS_DOTNET ?? null,
      platform: process.platform,
      arch: process.arch,
      os: os.release(),
      cpu: os.cpus()[0]?.model ?? null,
      cpuCount: os.cpus().length,
      userCpuMs: Math.round(resourceUsage.userCPUTime / 1000),
      systemCpuMs: Math.round(resourceUsage.systemCPUTime / 1000),
      maxRssKiB: resourceUsage.maxRSS,
    },
    adapters: capabilities,
    artifacts: packageArtifacts,
    gates,
    pilots,
    commands,
    limitations,
    scratch: keepScratch ? scratch : "removed-on-exit",
  };
  if (receiptPath) {
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
    fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    process.stdout.write(`Testing system receipt: ${receiptPath}\n`);
  }
  if (!keepScratch) fs.rmSync(scratch, { recursive: true, force: true });
}

const packageArtifacts = [];
async function main() {
  initialInputFingerprint = inputFingerprint();
  assertIsolatedTemporaryRoot(scratchRoot);
  fs.mkdirSync(consumer, { recursive: true });
  writeJson(consumer, "package.json", { name: "repoatlas-testing-system-consumer", version: "1.0.0", private: true, type: "module" });

  const analyzer = pack("analyzer");
  const cliPackage = pack("cli");
  packageArtifacts.push(analyzer, cliPackage);
  run(npmManager.executable, [...npmManager.args, "install", "--no-audit", "--no-fund", ...(npmOffline ? ["--offline"] : []),
    analyzer.filename, cliPackage.filename, "@typescript/native@npm:typescript@7.0.2",
    "vitest@4.1.12", "@vitest/coverage-v8@4.1.12", "@playwright/test@1.64.1"], consumer,
  [0], { timeout: 600_000 });

  const installedAnalyzer = path.join(consumer, "node_modules/@repoatlas/analyzer/package.json");
  const installedCli = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(installedAnalyzer), "the analyzer tarball must be installed in the consumer");
  assert.ok(fs.existsSync(installedCli), "the CLI tarball must be installed in the consumer");
  const require = createRequire(path.join(consumer, "package.json"));
  const analyzerRequire = createRequire(installedAnalyzer);
  const { parse: parseYaml } = analyzerRequire("yaml");
  const arch = require("@repoatlas/analyzer/architecture");
  const testingPath = require.resolve("@repoatlas/analyzer/testing");
  const testing = await import(pathToFileURL(testingPath).href);
  const versions = {
    vitest: JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/vitest/package.json"), "utf8")).version,
    playwright: JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@playwright/test/package.json"), "utf8")).version,
    analyzer: JSON.parse(fs.readFileSync(installedAnalyzer, "utf8")).version,
    cli: JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@repoatlas/cli/package.json"), "utf8")).version,
  };
  assert.equal(versions.vitest, "4.1.12");
  assert.equal(versions.playwright, "1.64.1");
  packageArtifacts.push({ name: "tool-versions", ...versions });

  // Run the fixture factory from the consumer so it imports only the installed public API.
  const consumerFixture = path.join(consumer, "testing-system-fixture.mjs");
  fs.copyFileSync(fixturePath, consumerFixture);
  const { testingSystemFixture, testingSystemSources } = await import(pathToFileURL(consumerFixture).href);
  const python = process.env.REPOATLAS_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  const dotnet = process.env.REPOATLAS_DOTNET ?? (process.platform === "win32" ? "dotnet.exe" : "dotnet");
  const pythonVersionResult = run(python, ["--version"], consumer);
  const pythonVersionOutput = pythonVersionResult.stdout + pythonVersionResult.stderr;
  const pythonVersion = pythonVersionOutput.match(/\d+\.\d+\.\d+/)?.[0];
  const dotnetSdkVersion = run(dotnet, ["--version"], consumer).stdout.trim();
  const dotnetRuntimes = run(dotnet, ["--list-runtimes"], consumer).stdout;
  const dotnetVersion = dotnetRuntimes.match(/^Microsoft\.NETCore\.App (\d+\.\d+\.\d+)\s/m)?.[1];
  assert.ok(pythonVersion, `could not record an exact Python version: ${pythonVersionOutput}`);
  assert.ok(dotnetVersion, `could not record an exact .NET runtime version: ${dotnetRuntimes}`);
  const config = testingSystemFixture({ python, dotnet, pythonVersion, dotnetVersion,
    dotnetBuildRoot: path.join(scratch, "dotnet-build"), nodeVersion: process.version.slice(1) });
  writeJson(consumer, ".repoatlas/config.yaml", config);
  const diskConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.deepEqual(config, diskConfig, "fixture config must match the file consumed by the CLI before any runs");
  for (const [relative, contents] of Object.entries(testingSystemSources())) write(consumer, relative, contents);
  // The generic fixture remains JSON-valid YAML and includes two non-npm workspaces without package manifests.
  for (const owner of ["tools/python", "tools/dotnet", "pilots/execbook"]) assert.equal(fs.existsSync(path.join(consumer, owner, "package.json")), false);

  // Use one committed ExecBook test as payload in a scratch-only pilot. The source worktree can be dirty;
  // read HEAD by object ID and compare its status before/after so no consumer file is ever changed.
  const execbook = path.resolve(repository, "../execbook");
  const execbookPath = "scripts/tests/test-discovery.integration.test.mjs";
  const execbookCheckout = fs.existsSync(path.join(execbook, ".git"));
  // This pilot deliberately migrates the legacy layout. An already migrated
  // checkout is a different input; use the recorded sanitized legacy fixture.
  const execbookAvailable = execbookCheckout && run("git", ["cat-file", "-e", `HEAD:${execbookPath}`], execbook, [0, 128],
    { recordOutput: false }).status === 0;
  const execbookStatusBefore = execbookAvailable
    ? run("git", ["status", "--porcelain", "--untracked-files=no"], execbook).stdout : null;
  const execbookRevision = execbookAvailable ? run("git", ["rev-parse", "HEAD"], execbook).stdout.trim() : null;
  if (execbookAvailable) {
    const tracked = run("git", ["ls-files", "--error-unmatch", execbookPath], execbook, [0, 1]);
    if (tracked.status !== 0 || !tracked.stdout.includes(execbookPath)) throw new Error(`The selected ExecBook pilot input is not committed: ${execbookPath}`);
  }
  const pilotSource = execbookAvailable
    ? run("git", ["show", `HEAD:${execbookPath}`], execbook, [0], { recordOutput: false }).stdout
    : execbookPilotSnapshot.test;
  const isolatedPilotPath = "pilots/execbook/scripts/tests/test-discovery.integration.test.mjs";
  write(consumer, isolatedPilotPath, pilotSource);

  const rootModel = arch.resolveRepositoryModel(config);
  assert.equal(rootModel.technical.find(({ id }) => id === "python").language, "python");
  assert.equal(rootModel.technical.find(({ id }) => id === "dotnet").language, "csharp");
  const system = arch.resolveTestingSystem(rootModel, config.testingSystem);
  const invalidNamePath = "apps/storefront/tests/src/features/orders/legacy.test.js";
  const missingHeaderPath = "apps/storefront/tests/e2e/missing-header.e2e.test.js";
  write(consumer, invalidNamePath, `import { test, expect } from "vitest";\ntest("still discovered by AST", () => expect(true).toBe(true));\n`);
  write(consumer, missingHeaderPath, `import { test, expect } from "@playwright/test";\ntest("missing declaration is found", async () => expect(true).toBe(true));\n`);
  const inspection = await testing.inspectTestingSystem({ root: consumer, config });
  assert.ok(inspection && typeof inspection === "object");
  const fileFacts = inspection.files.find(({ path: filename }) => filename === invalidNamePath);
  assert.ok(fileFacts && ["test", "executable-test", "test-candidate"].includes(fileFacts.role),
    "an AST-recognized test without an allowed suffix must remain in the repository inventory");
  const badName = inspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-009" && file === invalidNamePath);
  assert.equal(badName?.status, "violation");
  const absentHeader = inspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-013" && file === missingHeaderPath);
  assert.equal(absentHeader?.status, "violation", "an integration/e2e candidate without metadata must not be dropped from static checks");
  const execbookFinding = inspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-011" && file === isolatedPilotPath);
  const execbookName = inspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-009" && file === isolatedPilotPath);
  assert.equal(execbookFinding?.status, "violation", "the isolated sample must expose its test-root ownership mismatch");
  assert.equal(execbookName?.status, "passed", "the legacy filename itself already has an integration suffix");
  fs.rmSync(path.join(consumer, invalidNamePath));
  fs.rmSync(path.join(consumer, missingHeaderPath));
  pilots.push({ id: "static-inventory-negative-controls", status: "passed",
    invalidNameRetained: fileFacts.role, invalidNameRule: badName.ruleId, missingHeaderRule: absentHeader.ruleId });
  pilots.push(await verifyTestingHeaderMatrix({ testing, root: consumer, config }));
  pilots.push(await verifyTestingStaticRuleMatrix({ testing, root: consumer, config }));
  pilots.push(await verifyTestingEvidenceRuleMatrix({ testing, architecture: arch, root: consumer, config }));
  const inspected = arch.inspectTestFile(system, { path: "apps/storefront/tests/src/features/orders/total.unit.test.js",
    owner: "application:storefront", level: "unit", targets: [{ owner: "application:storefront", unit: "orders", responsibility: "src/features/orders" }], suiteId: "client-unit" });
  assert.equal(inspected.location.status, "matched");
  const execbookCurrent = arch.inspectTestFile(system, { path: isolatedPilotPath, owner: "technical:execbook", level: null,
    targets: [{ owner: "technical:execbook", responsibility: "scripts/tests" }] });
  const execbookProposed = arch.inspectTestFile(system, { path: "pilots/execbook/tests/scripts/tests/test-discovery.integration.test.mjs",
    owner: "technical:execbook", level: null, targets: [{ owner: "technical:execbook", responsibility: "scripts/tests" }] });
  assert.equal(execbookCurrent.location.status, "outside-test-root");
  assert.equal(execbookProposed.location.status, "matched");
  const pilotHelperPath = "pilots/execbook/scripts/check-test-ownership.mjs";
  const pilotSuiteTablePath = "pilots/execbook/scripts/lib/test-suites.mjs";
  const helperSource = execbookAvailable
    ? run("git", ["show", "HEAD:scripts/check-test-ownership.mjs"], execbook, [0], { recordOutput: false }).stdout
    : execbookPilotSnapshot.helper;
  const suiteTableSource = execbookAvailable
    ? run("git", ["show", "HEAD:scripts/lib/test-suites.mjs"], execbook, [0], { recordOutput: false }).stdout
    : execbookPilotSnapshot.suiteTable;
  const pilotTestSource = pilotSource
    .replace(" * Integration scenario: load a real temporary Vitest configuration and discover\n", " * @scenario-id execbook-test-ownership-discovery\n * @targets technical:execbook#responsibility:scripts\n * @covers EXECBOOK-TEST-OWNERSHIP-001\n * @scenario Test ownership follows files through moves and prevents overlapping gates.\n * @flow A test file moves between owner roots → actual Vitest selectors are reloaded → orphan and duplicate ownership are reported.\n * @expect Discovery selects the moved file once under its new gate, and test bodies remain unexecuted during discovery.\n * Integration scenario: load a real temporary Vitest configuration and discover\n")
    .replace("from '../check-test-ownership.mjs'", "from '../../scripts/check-test-ownership.mjs'");
  assert.notEqual(pilotTestSource, pilotSource, "the pilot migration must add a reviewable scenario contract");
  const pilotTestPath = "pilots/execbook/tests/scripts/test-discovery.integration.test.mjs";
  assert.equal(arch.inspectTestFile(system, { path: isolatedPilotPath, owner: "technical:execbook", level: null,
    targets: [{ owner: "technical:execbook", responsibility: "scripts" }] }).location.status, "outside-test-root");
  assert.equal(arch.inspectTestFile(system, { path: pilotTestPath, owner: "technical:execbook", level: "integration",
    targets: [{ owner: "technical:execbook", responsibility: "scripts" }] }).location.status, "matched");
  write(consumer, pilotHelperPath, helperSource);
  write(consumer, pilotSuiteTablePath, suiteTableSource);
  write(consumer, pilotTestPath, pilotTestSource);
  fs.rmSync(path.join(consumer, isolatedPilotPath));
  const execbookConfig = structuredClone(config);
  const execbookOwner = execbookConfig.testingSystem.owners.find(({ owner }) => owner === "technical:execbook");
  execbookOwner.management = "managed";
  execbookOwner.reason = null;
  execbookConfig.testingSystem.suites.push({
    id: "execbook-discovery-pilot", owner: "technical:execbook", kind: "integration", runner: "node-test",
    runnerVersion: process.version.slice(1), bridgeVersion: null, cwd: "pilots/execbook", config: null,
    files: { include: [pilotTestPath], exclude: [] }, timeoutMs: 120000, environment: "node", participants: [],
    variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }], prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
    command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
  });
  const requiredGate = execbookConfig.testingSystem.gates.find(({ id }) => id === "required-tests");
  requiredGate.scopeOwners.push("technical:execbook");
  requiredGate.requiredSuites.push({ suite: "execbook-discovery-pilot", variants: ["node"] });
  execbookConfig.testingSystem.requirements.push({ id: "EXECBOOK-TEST-OWNERSHIP-001", owner: "technical:execbook",
    description: "Moved tests remain assigned to exactly one primary gate, and discovery does not execute test bodies.",
    critical: false, variants: ["node"], review: { required: false, reviewer: null, reviewedAt: null, scope: null } });
  const pilotSystem = arch.resolveTestingSystem(arch.resolveRepositoryModel(execbookConfig), execbookConfig.testingSystem);
  const pilotInspection = await testing.inspectTestingSystem({ root: consumer, config: execbookConfig });
  const migratedFileFacts = pilotInspection.files.find(({ path: filename }) => filename === pilotTestPath);
  assert.ok(migratedFileFacts && ["test", "executable-test", "test-candidate"].includes(migratedFileFacts.role));
  assert.equal(pilotInspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-009" && file === pilotTestPath)?.status, "passed");
  assert.equal(pilotInspection.static.findings.find(({ ruleId, file }) => ruleId === "TEST-013" && file === pilotTestPath)?.status, "passed");
  const proposedFacts = arch.inspectTestFile(pilotSystem, { path: pilotTestPath, owner: "technical:execbook", level: "integration",
    targets: [{ owner: "technical:execbook", responsibility: "scripts" }], suiteId: "execbook-discovery-pilot" });
  assert.equal(proposedFacts.location.status, "matched");
  writeJson(consumer, ".repoatlas/config.yaml", execbookConfig);
  const pilotDiskConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.deepEqual(execbookConfig, pilotDiskConfig, "the pilot config passed to APIs must match the file consumed by the CLI before suite runs");
  const pilotDiscovery = command(installedCli, ["tests", "discover", "--suite", "execbook-discovery-pilot", "--variant", "node"], [0, 3]);
  const discoveryRuns = pilotDiscovery.value.runs ?? [];
  const discoveredFiles = discoveryRuns.flatMap((entry) => entry.discovery?.selectedFiles ?? []);
  assert.ok(discoveredFiles.includes(pilotTestPath), `the migrated selector must discover the pilot file: ${JSON.stringify(pilotDiscovery.value)}`);
  const pilotRun = command(installedCli, ["tests", "run", "--suite", "execbook-discovery-pilot", "--variant", "node"]);
  assert.ok(pilotRun.value.ok === true || pilotRun.value.passed === true || pilotRun.value.status === "passed",
    `the migrated behavior proof must execute successfully: ${JSON.stringify(pilotRun.value)}`);
  const pilotReports = [pilotRun.value, pilotRun.value.report, pilotRun.value.run,
    ...(pilotRun.value.runs ?? []), ...(pilotRun.value.suites ?? []), ...(pilotRun.value.reports ?? [])].filter(Boolean);
  const pilotCases = pilotReports.flatMap((entry) => entry.discovery?.cases ?? entry.cases ?? []);
  assert.ok(pilotCases.length > 0, "the installed Node runner must report the moved behavior test");
  const execbookStatusAfter = execbookAvailable
    ? run("git", ["status", "--porcelain", "--untracked-files=no"], execbook).stdout : null;
  if (execbookAvailable) assert.equal(execbookStatusAfter, execbookStatusBefore, "the isolated pilot must leave all ExecBook worktree changes untouched");
  pilots.push({ id: "execbook-isolated-pilot", status: "passed", source: execbookPath,
    sourceKind: execbookAvailable ? "local-committed-source" : "checked-in-sanitized-snapshot",
    snapshotProvenance: execbookAvailable ? null : execbookPilotSnapshot.provenance, sourceRevision: execbookRevision,
    sourceSha256: digest(pilotSource), migratedSha256: digest(pilotTestSource), helperSha256: digest(helperSource),
    currentLocation: execbookCurrent.location.status, proposedLocation: proposedFacts.location.status,
    proposedPath: proposedFacts.expectedPath, oldLocationFinding: execbookFinding.ruleId,
    legacyNameStatus: execbookName.status,
    classification: { level: "integration", rationale: "uses temporary filesystem mutations and real Vitest config discovery; discovery deliberately does not execute fixture test bodies" },
    imports: { sourceImport: "../check-test-ownership.mjs", migratedImport: "../../scripts/check-test-ownership.mjs",
      reviewedAndUpdatedForOwnerMirror: true, helperAndSuiteTableCopiedFromSameCommit: true },
    selector: { suite: "execbook-discovery-pilot", include: pilotTestPath, discovered: true },
    coverage: { mode: "none", rationale: "this migration pilot verifies test-selection behavior and has no declared production-source denominator" },
    discovery: { status: pilotDiscovery.value.status, level: discoveryRuns[0]?.discovery?.level,
      selectedFiles: discoveredFiles, limitations: discoveryRuns.flatMap((entry) => entry.limitations ?? []) },
    behaviorRun: pilotRun.value.status, cases: pilotCases.length,
    sourceWorktreeUnchanged: execbookAvailable ? true : "not-applicable; compatible legacy input unavailable" });
  pilots.push({ id: "execbook-upstream-checkout", status: execbookAvailable ? "observed" : "skipped",
    reason: execbookAvailable ? "Committed source was read by object ID; worktree status was unchanged."
      : "Compatible committed legacy ExecBook inputs are unavailable; the sanitized checked-in behavior snapshot ran instead.",
    sourceRevision: execbookRevision, sourceWorktreeUnchanged: execbookAvailable ? true : null });
  const projectedCapabilities = Object.fromEntries(["vitest", "node-test", "playwright", "external"].map((runner) =>
    [runner, arch.getTestingCapabilities(runner, "javascript")]));
  capabilities.runners = projectedCapabilities;
  assert.ok(!projectedCapabilities.external.capabilities.includes("imports"), "external result bridges must not claim static import analysis");
  pilots.push({ id: "installed-public-api-and-browser-safe-model", status: "passed",
    analyzer: versions.analyzer, cli: versions.cli, technicalOwnersWithoutManifests: ["python", "dotnet"],
    localMirror: inspected.expectedPath, api: inspection.apiVersion ?? inspection.testingSystem?.apiVersion ?? null });

  const cli = installedCli;
  const cliInspection = command(cli, ["tests", "inspect"]);
  assert.ok(cliInspection.value.ok === true || cliInspection.value.status === "observed" || cliInspection.value.status === "passed",
    `installed CLI inspection must complete: ${JSON.stringify(cliInspection.value)}`);
  assert.equal(cliInspection.value.operation, "inspect");
  const clientSuite = cliInspection.value.suites.find(({ id }) => id === "client-unit");
  assert.equal(clientSuite?.owner, "application:storefront");
  pilots.push({ id: "cli-inspection", status: "passed", suites: cliInspection.value.suites.length, owner: clientSuite.owner });

  for (const suite of config.testingSystem.suites) {
    const runnerName = suite.runner === "external" ? suite.command.executable : suite.runner;
    let versionOutput = null;
    if (suite.runner === "external") {
      const probe = suite.id === "python-bridge" ? run(python, ["--version"], path.join(consumer, suite.cwd))
        : run(dotnet, ["--list-runtimes"], path.join(consumer, suite.cwd));
      versionOutput = `${probe.stdout}${probe.stderr}`.trim();
    }
    const installedVersion = suite.runner === "vitest" ? versions.vitest
      : suite.runner === "playwright" ? versions.playwright
        : suite.runner === "node-test" ? process.version.slice(1)
        : suite.id === "python-bridge" ? versionOutput.match(/\d+\.\d+\.\d+/)?.[0]
          : versionOutput.match(/^Microsoft\.NETCore\.App (\d+\.\d+\.\d+)\s/m)?.[1];
    if (suite.runner === "external") {
      assert.equal(suite.runnerVersion, `${suite.id === "python-bridge" ? "python" : "dotnet"}/${installedVersion}`);
      assert.equal(suite.bridgeVersion, "repoatlas.test-bridge/v1");
    } else assert.equal(suite.runnerVersion, installedVersion, `frozen adapter version must match installed ${suite.id}`);
    capabilities[suite.id] = { runner: suite.runner, executable: runnerName, version: suite.runnerVersion, bridgeVersion: suite.bridgeVersion,
      installedVersion,
      status: suite.runner === "external" ? "bridge-executed" : "adapter-required" };
  }

  // The first failing run proves that a collected file and zero exit status cannot be fabricated as a pass.
  const positiveTest = "apps/storefront/tests/src/features/orders/total.unit.test.js";
  const originalPositiveTest = fs.readFileSync(path.join(consumer, positiveTest), "utf8");
  write(consumer, positiveTest, originalPositiveTest.replace("toBe(22)", "toBe(23)"));
  const failedRun = command(cli, ["tests", "run", "--suite", "client-unit", "--variant", "node"], [1, 2]);
  assert.ok(failedRun.value.ok === false || failedRun.value.status === "failed" || failedRun.value.report?.status === "failed",
    `a real assertion failure must remain a failure: ${JSON.stringify(failedRun.value)}`);
  gates.push({ id: "failure-is-not-pass", status: "passed", suite: "client-unit", observedStatus: "failed" });
  fs.writeFileSync(path.join(consumer, positiveTest), originalPositiveTest);
  fs.rmSync(path.join(consumer, ".repoatlas/testing-evidence"), { recursive: true, force: true });

  const successfulRuns = [];
  for (const suite of config.testingSystem.suites) {
    const result = command(cli, ["tests", "run", "--suite", suite.id, "--variant", suite.variants[0].id], [0]);
    assert.ok(result.value.ok === true || result.value.passed === true || result.value.status === "passed",
      `${suite.id} should pass in the installed consumer: ${JSON.stringify(result.value)}`);
    successfulRuns.push({ suiteId: suite.id, variantId: suite.variants[0].id, status: result.value.status,
      result: result.value.result ?? result.value.report?.result ?? null,
      cases: result.value.cases?.length ?? result.value.report?.cases?.length ?? result.value.run?.discovery?.cases?.length ??
        result.value.runs?.reduce((count, runReport) => count + (runReport.discovery?.cases?.length ?? 0), 0) ?? 0 });
    capabilities[suite.id].status = suite.runner === "external" ? "bridge-executed" : "runner-executed";
  }
  assert.ok(successfulRuns.every(({ cases }) => cases > 0), `every required suite must report actual cases: ${JSON.stringify(successfulRuns)}`);
  pilots.push({ id: "all-supported-runner-families", status: "passed", runs: successfulRuns,
      results: { vitest: versions.vitest, playwright: versions.playwright, node: process.version, python: `${python}/${pythonVersion}`,
        dotnetSdkVersion, dotnetRuntime: `${dotnet}/${dotnetVersion}` } });

  const unreviewedRequirement = structuredClone(config.testingSystem.requirements[0]);
  unreviewedRequirement.review = { required: true, reviewer: null, reviewedAt: null, scope: null };
  const requirements = arch.evaluateBehaviorRequirements({ requirements: [unreviewedRequirement],
    tests: [{ id: "order-total", covers: ["ORDER-PERSISTED-001"], status: "passed" }],
    runs: [{ id: "run-order-total", testId: "order-total", variantId: "node", status: "passed", fresh: true }], review: [] });
  assert.equal(requirements.status, "insufficient", "critical requirements need a current scoped review even with a successful linked test");
  const missingVariant = arch.evaluateBehaviorRequirements({ requirements: config.testingSystem.requirements,
    tests: [{ id: "order-total", covers: ["ORDER-PERSISTED-001"], status: "passed" }],
    runs: [{ id: "run-order-total", testId: "order-total", status: "passed", fresh: true }],
    review: [] });
  assert.equal(missingVariant.status, "insufficient", "a review cannot replace current evidence for each required variant");
  const reviewedRequirements = arch.evaluateBehaviorRequirements({ requirements: config.testingSystem.requirements,
    tests: [{ id: "order-total", covers: ["ORDER-PERSISTED-001"], status: "passed" }],
    runs: [{ id: "run-order-total", testId: "order-total", variantId: "node", status: "passed", fresh: true }], review: [] });
  assert.equal(reviewedRequirements.status, "passed");
  gates.push({ id: "behavior-requirement-review", status: "passed", withoutReview: requirements.status,
    missingVariant: missingVariant.status, withVariantReviewAndFreshRun: reviewedRequirements.status,
    reviewer: config.testingSystem.requirements[0].review.reviewer, reviewedAt: config.testingSystem.requirements[0].review.reviewedAt,
    scope: config.testingSystem.requirements[0].review.scope });

  const missingDenominator = arch.evaluateTestCoverage({
    policy: { mode: "enforce", metrics: ["lines"], thresholds: { lines: 80 }, exclude: [] },
    sources: [{ path: "src/unimported.js", role: "production" }],
    report: { fingerprint: { value: "same-inputs" }, files: [{ path: "src/imported.js", lines: { covered: 1, total: 1 } }] },
    expectedFingerprint: { value: "same-inputs" },
  });
  assert.equal(missingDenominator.status, "insufficient");
  assert.ok(missingDenominator.missing.includes("src/unimported.js"), "unimported production files remain in the coverage denominator");
  const belowThreshold = arch.evaluateTestCoverage({
    policy: { mode: "enforce", metrics: ["lines"], thresholds: { lines: 80 }, exclude: [] },
    sources: [{ path: "src/unimported.js", role: "production" }],
    report: { fingerprint: { value: "same-inputs" }, files: [{ path: "src/unimported.js", lines: { covered: 1, total: 2 } }] },
    expectedFingerprint: { value: "same-inputs" },
  });
  assert.ok(belowThreshold.missing.includes("threshold:lines:80"));
  const incompatibleShards = arch.mergeTestCoverageReports([
    { fingerprint: { value: "source-one" }, tool: { id: "vitest", version: "4.1.12" }, format: "istanbul-json", files: [] },
    { fingerprint: { value: "source-two" }, tool: { id: "vitest", version: "4.1.12" }, format: "istanbul-json", files: [] },
  ]);
  assert.equal(incompatibleShards.status, "unavailable", "reports from different source fingerprints must not merge");
  gates.push({ id: "coverage-denominator-threshold-and-shards", status: "passed",
    unimported: missingDenominator.missing, threshold: belowThreshold.missing, incompatibleShards: incompatibleShards.status });

  const receiptProbe = await testing.verifyTestingEvidence({ root: consumer, gate: "required-tests", scope: "selected" });
  assert.ok(receiptProbe && typeof receiptProbe === "object", "verify must report selected-scope limitations rather than passed");
  assert.ok(receiptProbe.status === "partial" || receiptProbe.status === "insufficient" || receiptProbe.passed === false,
    `selected scope cannot present a full repository pass: ${JSON.stringify(receiptProbe)}`);
  gates.push({ id: "selected-scope-is-partial", status: "passed", result: receiptProbe.status });

  const imported = path.join(scratch, "imported-report.json");
  writeJson(scratch, path.basename(imported), { apiVersion: "repoatlas.test-run/v1", runId: "untrusted-import",
    command: ["touch", path.join(scratch, "must-not-run")], scope: { suiteId: "client-unit", variantId: "node" },
    execution: { status: "completed", result: "passed", exitCode: 0 } });
  const importResult = command(cli, ["tests", "import", "--evidence", imported], [0, 3]);
  assert.equal(fs.existsSync(path.join(scratch, "must-not-run")), false, "imported evidence must never execute embedded command data");
  assert.ok(importResult.value.ok === false || importResult.value.trust?.status === "untrusted" || importResult.value.status === "untrusted" || importResult.value.status === "insufficient",
    `a synthetic imported JSON report is not trusted execution evidence: ${JSON.stringify(importResult.value)}`);
  gates.push({ id: "evidence-import-does-not-execute-or-trust", status: "passed", trust: importResult.value.trust?.status ?? importResult.value.status });

  const gateResult = command(cli, ["tests", "verify", "--gate", "required-tests"], [0, 3]);
  assert.ok(gateResult.value.ok === true || gateResult.value.passed === true || gateResult.value.status === "passed",
    `all current required suite results should satisfy the gate: ${JSON.stringify(gateResult.value)}`);
  gates.push({ id: "required-runner-matrix-gate", status: "passed", result: gateResult.value.status });

  const finalDiskConfig = parseYaml(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"), "utf8"));
  assert.deepEqual(execbookConfig, finalDiskConfig, "the final API config must still match the CLI's on-disk input after all runs");
  const after = testing.verifyTestingEvidence({ root: consumer, config: finalDiskConfig, gate: "required-tests", scope: "all" });
  assert.ok(after && typeof after.then === "function", "evidence verification is async and reads stored run artifacts");
  const verified = await after;
  assert.ok(verified.status === "passed" || verified.passed === true,
    `the unscoped current evidence should satisfy the gate: ${JSON.stringify(verified)}`);
  gates.push({ id: "api-cli-evidence-parity", status: "passed", cli: gateResult.value.status, api: verified.status });

  const pnpm = resolvePackageManager("corepack");
  const pnpmRoot = path.join(scratch, "pnpm-consumer");
  fs.mkdirSync(pnpmRoot, { recursive: true });
  writeJson(pnpmRoot, "package.json", {
    name: "repoatlas-testing-system-pnpm-consumer", version: "1.0.0", private: true, type: "module",
    dependencies: {
      "@repoatlas/analyzer": `file:${analyzer.filename}`,
      "@repoatlas/cli": `file:${cliPackage.filename}`,
    },
  });
  write(pnpmRoot, "pnpm-workspace.yaml", `${JSON.stringify({ overrides: { "@repoatlas/analyzer": `file:${analyzer.filename}` } })}\n`);
  const pnpmPrefix = ["pnpm@12.16.1"];
  const pnpmEnvironment = { COREPACK_HOME: path.join(scratch, "corepack-cache") };
  const pnpmVersion = run(pnpm.executable, [...pnpm.args, ...pnpmPrefix, "--version"], pnpmRoot, [0], { env: pnpmEnvironment }).stdout.trim();
  assert.equal(pnpmVersion, "12.16.1", "the pnpm installed-consumer lane records its exact manager version");
  run(pnpm.executable, [...pnpm.args, ...pnpmPrefix, "install", "--store-dir", path.join(scratch, "pnpm-store"), "--no-frozen-lockfile",
    ...(npmOffline ? ["--offline"] : [])], pnpmRoot, [0], { timeout: 600_000, env: pnpmEnvironment });
  const pnpmCli = path.join(pnpmRoot, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const pnpmConfig = testingSystemFixture({ pythonVersion: "3.14.4", dotnetVersion: "10.0.0", nodeVersion: process.version.slice(1) });
  pnpmConfig.testingSystem.requirements = [];
  pnpmConfig.testingSystem.gates = [{ id: "pnpm-node-smoke", scopeOwners: ["repository"],
    requiredSuites: [{ suite: "repository-unit", variants: ["node"] }], requiredCapabilities: [],
    policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }];
  const pnpmLegacyName = "tests/scripts/legacy.test.js";
  writeJson(pnpmRoot, ".repoatlas/config.yaml", pnpmConfig);
  for (const [relative, contents] of Object.entries(testingSystemSources())) write(pnpmRoot, relative, contents);
  for (const relative of ["apps/storefront/tests/src/features/orders/total.unit.test.js", "apps/storefront/tests/e2e/order.e2e.test.js"]) {
    const filename = path.join(pnpmRoot, relative);
    fs.writeFileSync(filename, fs.readFileSync(filename, "utf8").replace(/^\s*\* @covers [^\n]+\n/m, ""));
  }
  write(pnpmRoot, pnpmLegacyName, `import test from "node:test";\ntest("unapproved suffix stays visible", () => {});\n`);
  const pnpmInspect = command(pnpmCli, ["tests", "inspect"], [0, 1], pnpmRoot);
  assert.equal(pnpmInspect.value.apiVersion, "repoatlas.testing-inspection/v1",
    `the pnpm consumer must load installed inspection APIs: ${JSON.stringify(pnpmInspect.value)}`);
  assert.ok(pnpmInspect.value.suites.some(({ id, owner }) => id === "repository-unit" && owner === "repository"));
  assert.ok(pnpmInspect.value.static.findings.some(({ ruleId, file, status }) =>
    ruleId === "TEST-009" && file === pnpmLegacyName && status === "violation"),
  "the pnpm installed consumer must retain the negative naming control");
  fs.rmSync(path.join(pnpmRoot, pnpmLegacyName));
  const pnpmRun = command(pnpmCli, ["tests", "run", "--suite", "repository-unit", "--variant", "node"], [0], pnpmRoot);
  assert.ok(pnpmRun.value.ok === true || pnpmRun.value.passed === true || pnpmRun.value.status === "passed",
    `the pnpm consumer must run an installed native suite: ${JSON.stringify(pnpmRun.value)}`);
  const pnpmVerify = command(pnpmCli, ["tests", "verify", "--gate", "pnpm-node-smoke"], [0], pnpmRoot);
  assert.ok(pnpmVerify.value.ok === true || pnpmVerify.value.passed === true || pnpmVerify.value.status === "passed",
    `the pnpm consumer's authenticated local evidence must verify: ${JSON.stringify(pnpmVerify.value)}`);
  packageArtifacts.push({ name: "pnpm-consumer", manager: "pnpm", version: pnpmVersion, inspection: pnpmInspect.value.status,
    run: pnpmRun.value.status, verification: pnpmVerify.value.status, invalidNameControl: pnpmLegacyName });
  pilots.push({ id: "pnpm-installed-consumer", status: "passed", manager: "pnpm", version: pnpmVersion,
    packageInstall: "packed analyzer + CLI tarballs", operations: ["inspect", "run", "verify"], invalidNameControl: pnpmLegacyName,
    run: pnpmRun.value.status, gate: pnpmVerify.value.status });

  const retryCounter = path.join(scratch, "native-node-retry-counter");
  pnpmConfig.testingSystem.suites.find(({ id }) => id === "repository-unit").retryPolicy.retries = 1;
  writeJson(pnpmRoot, ".repoatlas/config.yaml", pnpmConfig);
  write(pnpmRoot, "tests/scripts/identity.unit.test.mjs", `import fs from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
const counter = ${JSON.stringify(retryCounter)};
test("records a native Node retry", () => {
  const attempt = fs.existsSync(counter) ? Number(fs.readFileSync(counter, "utf8")) + 1 : 1;
  fs.writeFileSync(counter, String(attempt));
  assert.equal(attempt, 2);
});
`);
  const nativeRetry = command(pnpmCli, ["tests", "run", "--suite", "repository-unit", "--variant", "node"], [1], pnpmRoot);
  const nativeAttempts = nativeRetry.value.runs.flatMap(({ attempts }) => attempts);
  assert.deepEqual(nativeAttempts.map(({ status }) => status), ["failed", "passed"], "installed Node retries must retain the failed and passing native attempts");
  assert.equal(new Set(nativeAttempts.map(({ caseId }) => caseId)).size, 1, "repeated native cases need stable identity");
  assert.equal(nativeRetry.value.passed, false, "a flaky pass cannot satisfy a strict suite");
  const nativeRetryGate = command(pnpmCli, ["tests", "verify", "--gate", "pnpm-node-smoke"], [1], pnpmRoot);
  assert.equal(nativeRetryGate.value.passed, false, "authenticated flaky evidence must remain insufficient for the strict gate");
  gates.push({ id: "installed-node-retry-history", status: "passed", attempts: nativeAttempts.map(({ attempt, status }) => ({ attempt, status })),
    suite: nativeRetry.value.status, strictGate: nativeRetryGate.value.status });

  gates.push(...await verifyTestingBacklog({ consumer, cli: installedCli, command, arch, testing, run, write, writeJson, require, scratch }));
  gates.push(...await verifyTestingProviderExtras({ consumer, arch, run, write, writeJson, require, scratch }));

  assert.equal(inputFingerprint()?.sha256, initialInputFingerprint?.sha256,
    "repository implementation inputs changed during the acceptance run; rerun against one fingerprint");
  successful = true;
}

function inputFingerprint() {
  const inputs = inputEvidence(repository);
  return { sha256: inputs.inputFingerprint, files: inputs.files };
}

try {
  await main();
  process.stdout.write(`Testing system installed-consumer acceptance passed (${commands.length} commands).\n`);
} finally {
  cleanup();
}
