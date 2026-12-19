#!/usr/bin/env node
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const targets = ["packages/analyzer/tests/integration/workspace/apply-change-plan.integration.test.ts",
  "packages/analyzer/tests/integration/workspace/apply-change-plan-recovery.integration.test.ts"];
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function parseArgs(argv) {
  const options = { samples: 5, workers: [2], coverageModes: [false], seed: 1, output: null };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    const value = () => {
      const next = argv[index + 1];
      assert.ok(next && !next.startsWith("--"), `${option} requires a value.`);
      index += 1;
      return next;
    };
    if (option === "--samples") options.samples = Number(value());
    else if (option === "--workers") options.workers = value().split(",").map(Number);
    else if (option === "--coverage") {
      if (argv[index + 1] === "both") { index += 1; options.coverageModes = [false, true]; }
      else options.coverageModes = [true];
    }
    else if (option === "--seed") options.seed = Number(value());
    else if (option === "--output") options.output = path.resolve(value());
    else if (option === "--help" || option === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${option}`);
  }
  if (options.help) return options;
  assert.ok(Number.isInteger(options.samples) && options.samples > 0, "--samples must be a positive integer.");
  assert.ok(options.workers.length > 0 && options.workers.every((workers) => Number.isInteger(workers) && workers > 0),
    "--workers must be a comma-separated list of positive integers.");
  assert.equal(new Set(options.workers).size, options.workers.length, "--workers must not repeat a value.");
  assert.ok(Number.isSafeInteger(options.seed) && options.seed >= 0, "--seed must be a non-negative safe integer.");
  assert.ok(options.output, "--output <path> is required; keep artifacts outside the checkout.");
  const relative = path.relative(root, options.output);
  assert.ok(relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative), "Write the report outside the checkout.");
  return options;
}

function git(args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  return result.status === 0 ? result.stdout.trim() : null;
}

function revisionIdentity() {
  const revision = git(["rev-parse", "HEAD"]);
  const diff = git(["diff", "--binary", "HEAD"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"]);
  return { revision, dirty: Boolean(diff || untracked), diffSha256: sha256(`${diff ?? ""}\0${untracked ?? ""}`) };
}

function processTree(rootPid) {
  if (process.platform !== "linux" || !rootPid) return null;
  const found = new Set();
  const visit = (pid) => {
    if (found.has(pid)) return;
    found.add(pid);
    try {
      const children = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim();
      for (const child of children.split(/\s+/).filter(Boolean)) visit(Number(child));
    } catch { /* Process exited between enumeration and sampling. */ }
  };
  visit(rootPid);
  let rssKiB = 0;
  let swapKiB = 0;
  for (const pid of found) {
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
      rssKiB += Number(status.match(/^VmRSS:\s+(\d+)\s+kB$/m)?.[1] ?? 0);
      swapKiB += Number(status.match(/^VmSwap:\s+(\d+)\s+kB$/m)?.[1] ?? 0);
    } catch { /* Process exited between enumeration and sampling. */ }
  }
  return { processes: found.size, rssKiB, swapKiB };
}

async function runPhase(name, command, args, env = {}) {
  const timeFormat = "@@MONOATLAS_TIME@@%e\t%U\t%S\t%M";
  const timed = process.platform === "linux" && fs.existsSync("/usr/bin/time");
  const executable = timed ? "/usr/bin/time" : command;
  const executableArgs = timed ? ["-f", timeFormat, command, ...args] : args;
  const start = process.hrtime.bigint();
  const child = spawn(executable, executableArgs, { cwd: root, env: { ...process.env, CI: "1", NO_COLOR: "1",
    npm_config_audit: "false", npm_config_fund: "false", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const stdout = [];
  const stderr = [];
  child.stdout.on("data", (chunk) => stdout.push(chunk));
  child.stderr.on("data", (chunk) => stderr.push(chunk));
  let peakTree = { processes: 0, rssKiB: 0, swapKiB: 0 };
  const sampleTree = () => {
    const current = processTree(child.pid);
    if (current) peakTree = { processes: Math.max(peakTree.processes, current.processes),
      rssKiB: Math.max(peakTree.rssKiB, current.rssKiB), swapKiB: Math.max(peakTree.swapKiB, current.swapKiB) };
  };
  sampleTree();
  const timer = setInterval(sampleTree, 100);
  const { status, signal } = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", (code, closeSignal) => resolve({ status: code, signal: closeSignal }));
  }).finally(() => clearInterval(timer));
  sampleTree();
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  const output = Buffer.concat(stdout).toString("utf8");
  const errorOutput = Buffer.concat(stderr).toString("utf8");
  const timeMatch = errorOutput.match(/@@MONOATLAS_TIME@@([0-9.]+)\t([0-9.]+)\t([0-9.]+)\t(\d+)/);
  const cleanStderr = errorOutput.replace(/@@MONOATLAS_TIME@@[^\r\n]*/g, "");
  return { name, elapsedMs, status, signal, stdout: output, stderr: cleanStderr,
    resources: { cpuUserSeconds: timeMatch ? Number(timeMatch[2]) : null,
      cpuSystemSeconds: timeMatch ? Number(timeMatch[3]) : null,
      maxRssKiB: timeMatch ? Number(timeMatch[4]) : null,
      peakProcessTreeRssKiB: process.platform === "linux" ? peakTree.rssKiB : null,
      peakProcessTreeSwapKiB: process.platform === "linux" ? peakTree.swapKiB : null,
      peakProcessTreeProcesses: process.platform === "linux" ? peakTree.processes : null,
      samplingIntervalMs: process.platform === "linux" ? 100 : null } };
}

function parseReporter(filename) {
  const report = JSON.parse(fs.readFileSync(filename, "utf8"));
  const cases = (report.testResults ?? []).flatMap((file) => (file.assertionResults ?? []).map((test) => ({
    file: path.relative(root, file.name).split(path.sep).join("/"),
    name: test.fullName || test.title,
    status: test.status,
    durationMs: test.duration ?? null,
    retries: test.retry ?? 0,
  })));
  return { success: report.success, counts: { suites: report.numTotalTestSuites, tests: report.numTotalTests,
    passed: report.numPassedTests, failed: report.numFailedTests, pending: report.numPendingTests }, cases };
}

function parseCoverage(filename) {
  const report = JSON.parse(fs.readFileSync(filename, "utf8"));
  assert.ok(report.total && Number.isFinite(report.total.lines?.total), "Vitest coverage summary is missing line counts.");
  return report.total;
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return { samplesMs: values, medianMs: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
    minimumMs: sorted[0], maximumMs: sorted.at(-1) };
}

function summarizeAvailable(values) {
  const available = values.filter(Number.isFinite);
  return available.length ? summarize(available) : null;
}

function help() {
  process.stdout.write("Usage: node scripts/performance/apply-change-plan.mjs --output <outside-checkout/report.json> [--workers 1,2] [--samples 5] [--coverage|--coverage both] [--seed 1]\n" +
    "Runs the focused integration test, recording package-build and Vitest wall times plus JSON per-case durations.\n" +
    "Samples interleave worker/coverage profiles in deterministic seed order. Coverage uses vitest.analyzer-coverage.config.js.\n");
}

const options = parseArgs(process.argv.slice(2));
if (options.help) help();
else {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-apply-change-benchmark-"));
  const startedAt = new Date().toISOString();
  const initialLoadAverage = os.loadavg();
  const samples = [];
  try {
    const initialIdentity = revisionIdentity();
    const targetFingerprints = Object.fromEntries(targets.map((target) => [target, sha256(fs.readFileSync(path.join(root, target)))]));
    const profiles = options.coverageModes.flatMap((coverage) => options.workers.map((workers) => ({ workers, coverage })));
    const orderedRuns = Array.from({ length: options.samples }, (_, round) => profiles
      .map((profile) => ({ ...profile, round: round + 1,
        order: sha256(`${options.seed}:${round + 1}:${profile.workers}:${profile.coverage}`) }))
      .sort((left, right) => left.order.localeCompare(right.order)));
    const runPlan = orderedRuns.flat();
    for (let index = 0; index < runPlan.length; index += 1) {
      const { workers, coverage, round } = runPlan[index];
      const runNumber = index + 1;
      const sampleDir = path.join(scratch, String(runNumber));
      fs.mkdirSync(sampleDir);
      const reportPath = path.join(sampleDir, "vitest.json");
      const coveragePath = path.join(sampleDir, "coverage");
      const config = coverage ? "vitest.analyzer-coverage.config.js" : "vitest.config.js";
      const build = await runPhase("build-packages", process.execPath, ["scripts/build-packages.mjs"]);
      fs.writeFileSync(path.join(sampleDir, "build.stdout.log"), build.stdout);
      fs.writeFileSync(path.join(sampleDir, "build.stderr.log"), build.stderr);
      assert.equal(build.status, 0, `Build failed in run ${runNumber}; see ${sampleDir}.`);

      const vitestArgs = ["run", "--config", config, "--project", "packages-integration", ...targets, "--maxWorkers", String(workers)];
      if (coverage) vitestArgs.push("--coverage", `--coverage.reportsDirectory=${coveragePath}`);
      const vitest = await runPhase("vitest", path.join(root, "node_modules/.bin/vitest"), vitestArgs,
        { MONOATLAS_VITEST_JSON_REPORT: reportPath });
      fs.writeFileSync(path.join(sampleDir, "vitest.stdout.log"), vitest.stdout);
      fs.writeFileSync(path.join(sampleDir, "vitest.stderr.log"), vitest.stderr);
      assert.equal(vitest.status, 0, `Vitest failed in run ${runNumber}; see ${sampleDir}.`);
      const reporter = parseReporter(reportPath);
      assert.equal(reporter.success, true, `Vitest JSON report failed in run ${runNumber}.`);
      assert.equal(reporter.counts.failed, 0, `Vitest reported failed cases in run ${runNumber}.`);
      assert.equal(reporter.counts.pending, 0, `Vitest reported pending cases in run ${runNumber}.`);
      assert.equal(reporter.counts.passed, reporter.cases.length, `Vitest JSON case inventory is incomplete in run ${runNumber}.`);
      let coverageSummary = null;
      if (coverage) {
        const summaryPath = path.join(coveragePath, "coverage-summary.json");
        coverageSummary = parseCoverage(summaryPath);
        for (const entry of fs.readdirSync(coveragePath, { withFileTypes: true })) {
          if (entry.name !== "coverage-summary.json") fs.rmSync(path.join(coveragePath, entry.name), { recursive: true, force: true });
        }
      }
      samples.push({ run: runNumber, round, workers, coverage,
        phases: { buildPackagesMs: build.elapsedMs, vitestWallMs: vitest.elapsedMs },
        resources: { buildPackages: build.resources, vitest: vitest.resources },
        reporter, coverageSummary, artifacts: { logs: sampleDir } });
      process.stderr.write(`apply-change-plan benchmark ${runNumber}/${runPlan.length}: workers=${workers}, coverage=${coverage}, Vitest ${(vitest.elapsedMs / 1000).toFixed(2)}s\n`);
    }
    const firstCases = samples[0].reporter.cases;
    for (const sample of samples.slice(1)) {
      assert.deepEqual(sample.reporter.cases.map(({ file, name, status }) => ({ file, name, status })),
        firstCases.map(({ file, name, status }) => ({ file, name, status })), "Test cases or statuses changed between samples.");
    }
    const coverageSamples = samples.filter(({ coverage }) => coverage);
    for (const sample of coverageSamples.slice(1)) {
      assert.deepEqual(sample.coverageSummary, coverageSamples[0].coverageSummary,
        "Covered lines and coverage counts changed between coverage samples.");
    }
    const files = [...new Set(firstCases.map(({ file }) => file))];
    const profileMeasurements = Object.fromEntries(profiles.map(({ workers, coverage }) => {
      const selected = samples.filter((sample) => sample.workers === workers && sample.coverage === coverage);
      const caseDurations = Object.fromEntries(firstCases.map(({ file, name }) => [`${file}::${name}`,
        summarize(selected.map((sample) => sample.reporter.cases.find((test) => test.file === file && test.name === name)?.durationMs ?? 0))]));
      const aggregateCaseDurations = selected.map(({ reporter }) => reporter.cases.reduce((total, test) => total + (test.durationMs ?? 0), 0));
      const throughputs = selected.map(({ phases, reporter }) => reporter.cases.length / (phases.vitestWallMs / 1000));
      return [`workers-${workers}-coverage-${coverage ? "on" : "off"}`, {
        buildPackages: summarize(selected.map(({ phases }) => phases.buildPackagesMs)),
        vitestWall: summarize(selected.map(({ phases }) => phases.vitestWallMs)),
        aggregate: { testCases: firstCases.length, casesPerSecond: summarize(throughputs),
          summedCaseDurationMs: summarize(aggregateCaseDurations),
          perFileCaseDurationMs: Object.fromEntries(files.map((file) => [file, summarize(selected.map(({ reporter }) =>
            reporter.cases.filter((test) => test.file === file).reduce((total, test) => total + (test.durationMs ?? 0), 0)))])),
          coverageSummary: coverage ? selected[0].coverageSummary : null },
        resources: Object.fromEntries(["cpuUserSeconds", "cpuSystemSeconds", "peakProcessTreeRssKiB",
          "peakProcessTreeSwapKiB", "peakProcessTreeProcesses"].map((metric) => [metric,
          summarizeAvailable(selected.map(({ resources }) => resources.vitest[metric]))])),
        cases: caseDurations,
      }];
    }));
    const report = { apiVersion: "monoatlas.apply-change-plan-benchmark/v1", status: "passed",
      identity: { ...initialIdentity, startedAt, targets: targetFingerprints, node: process.version, platform: process.platform,
        architecture: process.arch, cpu: os.cpus()[0]?.model ?? null, logicalCpus: os.availableParallelism?.() ?? os.cpus().length,
        totalMemoryBytes: os.totalmem(), freeMemoryBytesAtStart: os.freemem(), initialLoadAverage,
        workers: options.workers, coverageModes: options.coverageModes, samplesPerProfile: options.samples, seed: options.seed,
        packageLockSha256: sha256(fs.readFileSync(path.join(root, "package-lock.json"))) },
      measurements: { profiles: profileMeasurements },
      samples: samples.map(({ reporter, ...sample }) => ({ ...sample, counts: reporter.counts,
        cases: reporter.cases.map(({ file, name, status, durationMs, retries }) => ({ file, name, status, durationMs, retries })) })),
      limitations: ["Package build and Vitest wall time are separate phases; per-case durations are runner-reported and may overlap with setup/teardown.",
        "This target has no dedicated phase instrumentation for analyzer internals, so analysis and apply verification remain included in their owning test-case durations.",
        "Peak process-tree RSS, swap, and process count are sampled every 100ms on Linux; shorter peaks can be missed. GNU time provides CPU totals.",
        "The report distinguishes repetitions and coverage mode; cold OS page-cache control is unavailable, and host activity is represented only by the initial load average."] };
    report.identity.completedAt = new Date().toISOString();
    report.identity.freeMemoryBytesAtCompletion = os.freemem();
    report.identity.artifactDirectory = `${options.output}.artifacts-${Date.now()}`;
    for (const sample of report.samples) sample.artifacts.logs = path.join(report.identity.artifactDirectory, String(sample.run));
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    fs.writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(scratch, report.identity.artifactDirectory);
    process.stdout.write(`Benchmark report: ${options.output}\n`);
  } catch (error) {
    const failure = { apiVersion: "monoatlas.apply-change-plan-benchmark/v1", status: "failed", error: {
      message: error.message, stack: error.stack }, scratch, samples };
    fs.mkdirSync(path.dirname(options.output), { recursive: true });
    fs.writeFileSync(options.output, `${JSON.stringify(failure, null, 2)}\n`, { mode: 0o600 });
    process.stderr.write(`${error.message}\nLogs and report retained under ${scratch}\n`);
    process.exitCode = 1;
  }
}
