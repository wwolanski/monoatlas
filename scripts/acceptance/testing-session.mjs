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

function cli(args, accepted = [0]) {
  const cliPath = path.join(consumer, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const result = run(process.execPath, [cliPath, "tests", ...args, "--format", "json"], consumer, accepted);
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
    { ...structuredClone(base), id: "beta", files: { include: ["tests/scripts/beta-*.unit.test.mjs"], exclude: [] }, variants: [variant("node")] },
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

  cli(["inspect"]);
  const discovered = cli(["discover", "--suite", "alpha", "--variant", "first"], [0, 3]);
  assert.deepEqual(discovered.selectedFiles, ["tests/scripts/alpha-a.unit.test.mjs", "tests/scripts/alpha-b.unit.test.mjs"]);
  const first = cli(["run", "--gate", gate.id]);
  passed(first, "fresh gate execution");
  session(first, false);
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

  // A child modifies a fingerprinted source while its first shard executes.
  write("tests/scripts/alpha-a.unit.test.mjs", sources["tests/scripts/identity.unit.test.mjs"]
    .replace('import test from "node:test";', 'import test from "node:test";\nimport fs from "node:fs";')
    .replace('() => assert.equal(runnerName(), "node-test")', '() => { assert.equal(runnerName(), "node-test"); fs.appendFileSync(new URL("../../scripts/identity.js", import.meta.url), "\\n// mutation during execution\\n"); }'));
  const mutated = cli(["run", "--gate", gate.id, "--force"], [1, 2, 3]);
  assert.equal(mutated.passed, false, "mutating execution cannot produce a passing gate");
  assert.ok([...(mutated.runs ?? []), ...(mutated.results ?? []).flatMap((entry) => entry.runs ?? [])]
    .some(({ inputsUnchanged }) => inputsUnchanged === false), "mutation is observed by a before/after fingerprint");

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
      "tests", "run", "--suite", "beta", "--variant", "node", "--format", "json"], {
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
