import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assertIsolatedTemporaryRoot } from "./isolated-scratch.mjs";
import { resolvePackageManager } from "./package-manager.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const npm = resolvePackageManager("npm");
const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "repoatlas-testing-session-"));
const consumer = path.join(scratch, "consumer");
const artifacts = path.join(scratch, "artifacts");
const keepScratch = process.env.REPOATLAS_KEEP_TESTING_SESSION_ACCEPTANCE === "1";
const receiptPath = process.env.REPOATLAS_TESTING_SESSION_RECEIPT;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const commands = [];
const measurements = [];
const packed = [];
const started = performance.now();
let successful = false;

function write(relative, contents) {
  const filename = path.join(consumer, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}
const writeJson = (relative, value) => write(relative, `${JSON.stringify(value, null, 2)}\n`);

function run(executable, args, cwd = consumer, accepted = [0]) {
  const begin = performance.now();
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", timeout: 600_000,
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false",
      ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? { npm_config_offline: "true" } : {}) } });
  commands.push({ executable, args, cwd: path.relative(scratch, cwd), status: result.status,
    elapsedMs: Math.round(performance.now() - begin), outputSha256: sha256(`${result.stdout}\n${result.stderr}`) });
  if (result.error) throw result.error;
  let output = result.stdout;
  if (!accepted.includes(result.status)) {
    try {
      const report = JSON.parse(output);
      output = JSON.stringify({ status: report.status, errors: report.errors, reasons: report.reasons,
        suites: report.suites?.map(({ suiteId, variantId, status, reasons }) => ({ suiteId, variantId, status, reasons })),
        findings: report.findings?.filter((finding) => finding.passed === false || finding.status === "violation"),
        runs: report.runs?.map(({ scope, errors, inputsUnchanged }) => ({ scope, errors, inputsUnchanged })) }, null, 2);
    } catch { /* Package-manager failures are plain text. */ }
  }
  assert.ok(accepted.includes(result.status), `${executable} ${args.join(" ")} exited ${result.status}\n${output?.slice(-6000)}\n${result.stderr?.slice(-3000)}`);
  return result;
}

function pack(name) {
  fs.mkdirSync(artifacts, { recursive: true });
  const output = run(npm.executable, [...npm.args, "pack", "--json", "--pack-destination", artifacts], path.join(repository, "packages", name));
  const filename = path.join(artifacts, JSON.parse(output.stdout)[0].filename);
  packed.push({ name, sha256: sha256(fs.readFileSync(filename)), bytes: fs.statSync(filename).size });
  return filename;
}

function testingCommand(args, format, accepted) {
  const cliPath = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const outputArgs = format === "json" ? ["--format", "json", "--full"] : ["--format", format];
  return run(process.execPath, [cliPath, "tests", ...args, ...outputArgs], consumer, accepted);
}

function cli(args, accepted = [0]) {
  const result = testingCommand(args, "json", accepted);
  let report;
  try { report = JSON.parse(result.stdout); }
  catch (error) { throw new Error(`Expected a JSON report: ${result.stdout}\n${result.stderr}`, { cause: error }); }
  const elapsedMs = commands.at(-1).elapsedMs;
  const warm = report.results?.length > 0 && report.results.every(({ reused }) => reused === true);
  const budgetMs = args[0] === "inspect" ? 10_000 : args[0] === "verify" ? 15_000
    : args[0] === "run" && args.includes("--gate") ? warm ? 30_000 : 120_000 : null;
  if (budgetMs !== null) assert.ok(elapsedMs <= budgetMs, `${args.join(" ")} exceeded its synthetic-fixture budget: ${elapsedMs} > ${budgetMs} ms`);
  measurements.push({ operation: args.join(" "), elapsedMs, budgetMs, status: report.status,
    exitCode: report.exitCode, outputBytes: Buffer.byteLength(result.stdout), session: report.session ?? null, performance: report.performance ?? null });
  return report;
}

function passed(report, label) {
  assert.equal(report.apiVersion, "repoatlas.test-gate/v1", label);
  assert.equal(report.passed, true, `${label}: status=${report.status}, exitCode=${report.exitCode}`);
  assert.equal(report.status, "passed", label);
  assert.equal(report.exitCode, 0, label);
  assert.ok(report.suites?.every((suite) => suite.passed === true), `${label}: every required suite passes`);
}

function session(report, reused, variants = 3) {
  assert.equal(report.session?.staticAnalyses, 1, "one static analysis per gate session");
  assert.equal(report.session?.runnerConcurrency, 1, "gate runners execute sequentially");
  assert.equal(report.results?.length, variants, "one result per gate suite/variant");
  assert.ok(report.results.every((result) => result.reused === reused), `expected reused=${reused}`);
}

const runIds = (report) => (report.runs ?? report.results.flatMap((entry) => entry.runs ?? [])).map(({ runId }) => runId).sort();

async function main() {
  fs.mkdirSync(consumer, { recursive: true });
  writeJson("package.json", { name: "repoatlas-testing-session-consumer", version: "1.0.0", private: true, type: "module" });
  const analyzerArchive = pack("analyzer");
  const cliArchive = pack("cli");
  run(npm.executable, [...npm.args, "install", "--no-audit", "--no-fund", analyzerArchive, cliArchive]);
  const require = createRequire(path.join(consumer, "package.json"));
  assert.ok(require.resolve("@repoatlas/analyzer/testing").startsWith(path.join(consumer, "node_modules")));
  fs.copyFileSync(fileURLToPath(new URL("./fixtures/testing-system.mjs", import.meta.url)), path.join(consumer, "fixture.mjs"));
  const { testingSystemFixture, testingSystemSources } = await import(pathToFileURL(path.join(consumer, "fixture.mjs")).href);
  const config = testingSystemFixture({ nodeVersion: process.version.slice(1) });
  config.workspaces = {};
  config.applications = {};
  config.technical = {};
  const system = config.testingSystem;
  system.owners = system.owners.filter(({ owner }) => owner === "repository");
  system.requirements = [];
  const base = system.suites.find(({ id }) => id === "repository-unit");
  const variant = (id, shards = ["1/1"]) => ({ id, required: true, project: null, platform: "any", shards });
  system.suites = [
    { ...structuredClone(base), id: "alpha", files: { include: ["tests/scripts/alpha-*.unit.test.mjs"], exclude: [] },
      variants: [variant("first", ["1/2", "2/2"]), variant("second", ["1/2", "2/2"])] },
    { ...structuredClone(base), id: "beta", files: { include: ["tests/scripts/beta-*.unit.test.mjs"], exclude: [] },
      variants: [variant("node")], requiredCapabilities: ["inventory"] },
  ];
  const gate = { id: "all-native", scopeOwners: ["repository"],
    requiredSuites: system.suites.map((suite) => ({ suite: suite.id, variants: suite.variants.map(({ id }) => id) })),
    requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } };
  system.gates = [gate];
  const sources = testingSystemSources();
  write("scripts/identity.js", sources["scripts/identity.js"]);
  for (const name of ["alpha-a", "alpha-b", "beta-a"]) {
    write(`tests/scripts/${name}.unit.test.mjs`, sources["tests/scripts/identity.unit.test.mjs"]
      .replace("reports the repository test runner", `${name} reports the repository test runner`));
  }
  writeJson(".repoatlas/config.yaml", config);

  const cache = "tests/scripts/__pycache__";
  write(`${cache}/identity.cpython-324.pyc`, "compiled Python payload\n");
  const inspection = cli(["inspect"]);
  assert.equal(inspection.static.capabilitiesBySuite.alpha.inventory.status, "observed");
  assert.equal(inspection.static.capabilitiesBySuite.alpha.inventory.reasons, undefined);
  const inspectionText = testingCommand(["inspect"], "text", [0]).stdout;
  assert.match(inspectionText, /^RepoAtlas tests inspect: observed/m);
  assert.match(inspectionText, /^Scope: repository/m);
  assert.match(inspectionText, /^Inventory: \d+ files, 3 executable tests, 2 suites/m);
  assert.match(inspectionText, /^Test execution: not-run/m);
  assert.doesNotMatch(inspectionText, /^\s*\{"apiVersion"/m);
  const discovered = cli(["discover", "--suite", "alpha", "--variant", "first"], [0, 3]);
  assert.deepEqual(discovered.selectedFiles, ["tests/scripts/alpha-a.unit.test.mjs", "tests/scripts/alpha-b.unit.test.mjs"]);
  const first = cli(["run", "--gate", gate.id]);
  passed(first, "fresh gate execution");
  session(first, false);
  for (const { inputChanges } of first.runs) {
    assert.equal(inputChanges.before, inputChanges.after);
    assert.deepEqual([inputChanges.added, inputChanges.removed, inputChanges.modified, inputChanges.metadataChanged], [[], [], [], false]);
  }
  assert.equal(first.runs.length, 5, "every declared gate variant and shard executes");
  assert.deepEqual(first.runs.map(({ scope }) => `${scope.suiteId}:${scope.variantId}:${scope.shard}`).sort(),
    ["alpha:first:1/2", "alpha:first:2/2", "alpha:second:1/2", "alpha:second:2/2", "beta:node:1/1"]);

  const reused = cli(["run", "--gate", gate.id]);
  passed(reused, "unchanged gate evidence");
  session(reused, true);
  assert.deepEqual(runIds(reused), runIds(first), "reuse preserves authenticated run identities");
  const forced = cli(["run", "--gate", gate.id, "--force"]);
  passed(forced, "forced gate execution");
  session(forced, false);
  assert.ok(runIds(forced).every((id) => !runIds(first).includes(id)), "force creates new run identities");
  passed(cli(["run", "--suite", "beta", "--variant", "node"]), "individual native suite execution");
  passed(cli(["verify", "--gate", gate.id]), "verification after the gate run");
  const unknown = cli(["run", "--gate", "unknown-gate"], [2]);
  assert.equal(unknown.status, "configuration-error");
  assert.equal(unknown.passed, false);

  write("scripts/identity.js", 'export function runnerName() { return "changed"; }\n');
  const changed = cli(["run", "--gate", gate.id], [1, 2, 3]);
  assert.equal(changed.passed, false, "changed source cannot reuse a passing gate");
  assert.ok(changed.results.some(({ reused }) => reused === false), "changed inputs execute again");
  assert.equal(cli(["verify", "--gate", gate.id], [1, 2, 3]).passed, false);
  write("scripts/identity.js", sources["scripts/identity.js"]);

  const copied = `${cache}/nested/alpha-copy.unit.test.mjs`;
  write(copied, sources["tests/scripts/identity.unit.test.mjs"]);
  const alpha = system.suites[0];
  const originalFiles = alpha.files;
  alpha.files = { include: ["tests/scripts/**/alpha-*.unit.test.mjs"], exclude: [] };
  writeJson(".repoatlas/config.yaml", config);
  const overlapping = cli(["inspect"], [0, 1]);
  const blockedInventory = overlapping.static.capabilitiesBySuite.alpha.inventory;
  assert.equal(blockedInventory.status, "unavailable");
  const boundaryReason = { code: "inventory-boundary-selector", path: cache, source: "suite-declaration", role: "generated" };
  assert.deepEqual(blockedInventory.reasons.find(({ code }) => code === boundaryReason.code), boundaryReason);
  const expectedReasonText = (suite) => `Inventory unavailable for ${suite}: inventory-boundary-selector at ${cache} (suite-declaration)`;
  assert.ok(testingCommand(["inspect"], "text", [0, 1]).stdout.includes(expectedReasonText("alpha")));
  assert.ok(overlapping.files.every(({ path: file, executable }) => file !== copied || executable === false),
    "selected cache payload cannot become an executable test");
  const betaRun = ["run", "--suite", "beta", "--variant", "node"];
  const blockedRun = cli(betaRun, [3]);
  assert.equal(blockedRun.status, "insufficient");
  const runInventory = blockedRun.runs[0].capabilities.find(({ id }) => id === "inventory");
  assert.equal(runInventory.status, "unavailable");
  assert.deepEqual(runInventory.reasons, blockedInventory.reasons);
  const runText = testingCommand(betaRun, "text", [3]).stdout;
  assert.ok(runText.includes(expectedReasonText("beta")));
  assert.doesNotMatch(runText, /^\s*\{"apiVersion"/m);
  alpha.files.exclude.push(`${cache}/**`);
  writeJson(".repoatlas/config.yaml", config);
  assert.equal(cli(["inspect"]).static.capabilitiesBySuite.alpha.inventory.status, "observed");
  passed(cli(["run", "--gate", gate.id]), "gate with explicitly excluded cache payload");
  alpha.files = originalFiles;
  writeJson(".repoatlas/config.yaml", config);
  fs.rmSync(path.join(consumer, cache), { recursive: true });

  const missingAssertion = "tests/scripts/alpha-a.unit.test.mjs";
  const originalTest = fs.readFileSync(path.join(consumer, missingAssertion), "utf8");
  write(missingAssertion, 'import test from "node:test";\ntest("has no assertions", () => {});\n');
  const violations = cli(["inspect"], [1]);
  assert.ok(violations.static.diagnostics.some(({ ruleId, location }) => ruleId === "VITEST-001" && location.file === missingAssertion));
  const violationText = testingCommand(["inspect"], "text", [1]).stdout;
  assert.match(violationText, /^RepoAtlas tests inspect: failed/m);
  assert.match(violationText, /^ERROR VITEST-001\ntests\/scripts\/alpha-a\.unit\.test\.mjs/m);
  assert.doesNotMatch(violationText, /^\s*\{"apiVersion"/m);
  write(missingAssertion, originalTest);
  writeJson(".repoatlas/config.yaml", {});
  assert.equal(cli(["inspect"], [2]).status, "configuration-error");
  const configurationText = testingCommand(["inspect"], "text", [2]).stdout;
  assert.match(configurationText, /^RepoAtlas tests inspect: configuration-error/m);
  assert.match(configurationText, /^ERROR .*\.repoatlas\/config\.yaml/m);
  writeJson(".repoatlas/config.yaml", config);

  if (process.argv.includes("--benchmark")) {
    const testing = await import(pathToFileURL(require.resolve("@repoatlas/analyzer/testing")).href);
    for (const count of [1, 10, 50]) {
      system.suites = [{ ...structuredClone(base), id: "batch", files: { include: ["tests/scripts/*.unit.test.mjs"], exclude: [] },
        variants: Array.from({ length: count }, (_, index) => variant(`variant-${index + 1}`)) }];
      system.gates = [{ ...gate, requiredSuites: [{ suite: "batch", variants: system.suites[0].variants.map(({ id }) => id) }] }];
      writeJson(".repoatlas/config.yaml", config);
      const options = { root: consumer, gate: gate.id, evidenceDirectory: path.join(scratch, `evidence-${count}`) };
      for (const mode of ["cold", "warm", "force"]) {
        const begin = performance.now();
        const result = await testing.runTestingSystem({ ...options, force: mode === "force" });
        const elapsedMs = Math.round(performance.now() - begin);
        passed(result, `${count} variants/${mode}`);
        session(result, mode === "warm", count);
        const budgetMs = mode === "warm" ? 30_000 : 120_000;
        assert.ok(elapsedMs <= budgetMs, `${count} variants/${mode} exceeded its synthetic-fixture budget: ${elapsedMs} > ${budgetMs} ms`);
        measurements.push({ operation: "batch", variants: count, mode, elapsedMs, budgetMs,
          session: result.session, performance: result.performance ?? null });
      }
      const begin = performance.now();
      const separateOptions = { root: consumer, evidenceDirectory: path.join(scratch, `separate-${count}`) };
      const separateMeasurements = [];
      for (const { id } of system.suites[0].variants) {
        const result = await testing.runTestingSystem({ ...separateOptions, suite: "batch", variant: id });
        passed(result, "separate suite execution");
        separateMeasurements.push(result.performance ?? null);
      }
      const verified = await testing.verifyTestingEvidence({ ...separateOptions, gate: gate.id });
      passed(verified, "separate suite verification");
      separateMeasurements.push(verified.performance ?? null);
      measurements.push({ operation: "separate-suite-runs-and-verify", variants: count, elapsedMs: Math.round(performance.now() - begin),
        performance: separateMeasurements,
        staticAnalyses: separateMeasurements.reduce((sum, entry) => sum + (entry?.phases?.filter(({ phase }) => phase === "workspace-inventory").length ?? 0), 0) });
      if (count === 50) {
        const cliBatch = cli(["run", "--gate", gate.id, "--force"]);
        passed(cliBatch, "50 variants through installed CLI and JSON serialization");
        session(cliBatch, false, count);
        Object.assign(measurements.at(-1), { operation: "batch-cli", variants: count, mode: "force" });
      }

    }
    system.suites = [
      { ...structuredClone(base), id: "alpha", files: { include: ["tests/scripts/alpha-*.unit.test.mjs"], exclude: [] },
        variants: [variant("first", ["1/2", "2/2"]), variant("second", ["1/2", "2/2"])] },
      { ...structuredClone(base), id: "beta", files: { include: ["tests/scripts/beta-*.unit.test.mjs"], exclude: [] }, variants: [variant("node")] },
    ];
    system.gates = [gate];
    writeJson(".repoatlas/config.yaml", config);
  }

  // A child changes the source manifest while its first shard executes.
  write("scripts/removed.js", "export {};\n");
  const retargetSymlink = process.platform === "win32" ? "" : `
    fs.unlinkSync(new URL("../../scripts/repointed.js", import.meta.url));
    fs.symlinkSync("added.js", new URL("../../scripts/repointed.js", import.meta.url));`;
  if (retargetSymlink) fs.symlinkSync("identity.js", path.join(consumer, "scripts/repointed.js"));
  write("tests/scripts/alpha-a.unit.test.mjs", sources["tests/scripts/identity.unit.test.mjs"]
    .replace('import test from "node:test";', 'import test from "node:test";\nimport fs from "node:fs";')
    .replace('() => assert.equal(runnerName(), "node-test")', `() => {
      assert.equal(runnerName(), "node-test");
      fs.appendFileSync(new URL("../../scripts/identity.js", import.meta.url), "\\n// mutation during execution\\n");
      fs.unlinkSync(new URL("../../scripts/removed.js", import.meta.url));
      fs.writeFileSync(new URL("../../scripts/added.js", import.meta.url), "export {};\\n");${retargetSymlink}
    }`));
  const gateRun = ["run", "--gate", gate.id, "--force"];
  const mutated = cli(gateRun, [3]);
  assert.equal(mutated.status, "stale");
  assert.equal(mutated.passed, false, "mutating execution cannot produce a passing gate");
  const changes = mutated.inputChanges;
  assert.notEqual(changes.before, changes.after);
  assert.deepEqual(changes.added, ["scripts/added.js"]);
  assert.deepEqual(changes.removed, ["scripts/removed.js"]);
  assert.deepEqual(changes.modified, ["scripts/identity.js", ...(retargetSymlink ? ["scripts/repointed.js"] : [])]);
  assert.equal(changes.metadataChanged, false);
  assert.ok([...(mutated.runs ?? []), ...(mutated.results ?? []).flatMap((entry) => entry.runs ?? [])]
    .some(({ inputsUnchanged, inputChanges }) => inputsUnchanged === false && inputChanges.modified.includes("scripts/identity.js")),
    "mutation is observed by the suite fingerprint as well as the gate generation");
  fs.rmSync(path.join(consumer, "scripts/added.js"));
  write("scripts/removed.js", "export {};\n");
  if (retargetSymlink) {
    fs.unlinkSync(path.join(consumer, "scripts/repointed.js"));
    fs.symlinkSync("identity.js", path.join(consumer, "scripts/repointed.js"));
  }
  const mutationText = testingCommand(gateRun, "text", [3]).stdout;
  assert.match(mutationText, /^RepoAtlas tests run: stale/m);
  assert.match(mutationText, /^Added test input: scripts\/added\.js$/m);
  assert.match(mutationText, /^Removed test input: scripts\/removed\.js$/m);
  assert.match(mutationText, /^Modified test input: scripts\/identity\.js$/m);
  if (retargetSymlink) fs.unlinkSync(path.join(consumer, "scripts/repointed.js"));

  if (process.platform === "win32") {
    measurements.push({ operation: "cli-cancellation", status: "unsupported",
      reason: "Windows does not deliver SIGTERM to Node signal handlers; API AbortSignal remains available." });
  } else {
    // Exercise the installed CLI's signal handler and its real runner descendants.
    const marker = path.join(scratch, "cancellation-pids.json");
    write("scripts/identity.js", sources["scripts/identity.js"]);
    write("tests/scripts/beta-a.unit.test.mjs", sources["tests/scripts/identity.unit.test.mjs"]
      .replace('import test from "node:test";', 'import test from "node:test";\nimport fs from "node:fs";\nimport { spawn } from "node:child_process";')
      .replace('() => assert.equal(runnerName(), "node-test")', `async () => {
        assert.equal(runnerName(), "node-test");
        const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
        fs.writeFileSync(${JSON.stringify(marker + ".tmp")}, JSON.stringify({ runner: process.pid, child: child.pid }));
        fs.renameSync(${JSON.stringify(marker + ".tmp")}, ${JSON.stringify(marker)});
        await new Promise((resolve) => setTimeout(resolve, 60_000));
      }`));
    const child = spawn(process.execPath, [path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js"),
      "tests", "run", "--suite", "beta", "--variant", "node", "--format", "json", "--full"], {
      cwd: consumer, stdio: ["ignore", "pipe", "ignore"],
    });
    let output = "";
    child.stdout.on("data", (bytes) => { output += bytes; });
    const completed = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let pids;
    let timeout;
    try {
      const waiting = performance.now();
      while (!fs.existsSync(marker) && performance.now() - waiting < 15_000) await delay(25);
      assert.ok(fs.existsSync(marker), "the cancellation scenario must reach its actual runner");
      pids = JSON.parse(fs.readFileSync(marker, "utf8"));
      const cancelledAt = performance.now();
      child.kill("SIGTERM");
      const result = await Promise.race([completed, new Promise((_, reject) => {
        timeout = setTimeout(() => reject(new Error("CLI cancellation exceeded 5 seconds")), 5000);
      })]);
      assert.deepEqual(result, { code: 2, signal: null }, "the CLI handles cancellation and returns its execution-error result");
      assert.equal(JSON.parse(output).status, "execution-error");
      for (const pid of Object.values(pids)) {
        assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "cancelled runner descendants are reaped");
      }
      measurements.push({ operation: "cli-cancellation", status: "execution-error", elapsedMs: Math.round(performance.now() - cancelledAt), budgetMs: 5000 });
    } finally {
      clearTimeout(timeout);
      child.kill("SIGKILL");
      for (const pid of Object.values(pids ?? {})) {
        try { process.kill(pid, "SIGKILL"); } catch { /* Already cleaned by the runner adapter. */ }
      }
      await completed;
    }
  }
  successful = true;
}

try {
  await main();
  console.log("Testing session installed-consumer acceptance passed.");
  if (process.argv.includes("--benchmark")) console.table(measurements.filter(({ variants }) => variants)
    .map(({ operation, variants, mode, elapsedMs, session, staticAnalyses }) => ({ operation, variants,
      mode: mode ?? "separate", elapsedMs, staticAnalyses: session?.staticAnalyses ?? staticAnalyses })));
} finally {
  const receipt = { apiVersion: "repoatlas.testing-session-acceptance/v1", status: successful ? "passed" : "failed",
    elapsedMs: Math.round(performance.now() - started), environment: { node: process.version, platform: process.platform, arch: process.arch,
      os: os.release(), maxRssKiB: process.resourceUsage().maxRSS },
    consumerLockfileSha256: fs.existsSync(path.join(consumer, "package-lock.json")) ? sha256(fs.readFileSync(path.join(consumer, "package-lock.json"))) : null,
    configurationSha256: fs.existsSync(path.join(consumer, ".repoatlas/config.yaml")) ? sha256(fs.readFileSync(path.join(consumer, ".repoatlas/config.yaml"))) : null,
    packages: packed, commands, measurements,
    limitations: ["Native Node runner only; timings describe this host and include real subprocess execution.",
      "Batch benchmarks call the installed public API in one process; cold and warm refer to the evidence store.",
      "maxRssKiB measures the harness process, not aggregate child-process memory."], scratch: keepScratch ? scratch : "removed-on-exit" };
  if (receiptPath) {
    fs.mkdirSync(path.dirname(path.resolve(receiptPath)), { recursive: true });
    fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  }
  if (keepScratch) console.log(`Testing session scratch: ${scratch}`);
  else {
    fs.rmSync(path.join(os.tmpdir(), "repoatlas-test-evidence", sha256(consumer)), { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
