import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const defaultExecbook = path.resolve(repository, "../execbook");
const pinnedRepoAtlas = "82ca5df7647370f0d8b114378b23ada09d86b892";
const pinnedExecbook = "7e74e1efc6a61183bc2fb4bd38c4c9570668f70e";
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

function parseArguments(argv) {
  const options = { execbook: defaultExecbook, repoAtlas: "working-tree", execbookRevision: "working-tree",
    baselineRepoAtlas: pinnedRepoAtlas, baselineExecbook: pinnedExecbook,
    samples: 3, workers: 2, memoryBudget: 6144, workerMemory: 3072, timeout: 240000,
    mode: "warm", scenario: "none", variant: "both", textSample: false, output: null, keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[++index];
      assert.ok(next && !next.startsWith("--"), `${argument} requires a value.`);
      return next;
    };
    if (argument === "--execbook") options.execbook = path.resolve(value());
    else if (argument === "--repoatlas-revision") options.repoAtlas = value();
    else if (argument === "--execbook-revision") options.execbookRevision = value();
    else if (argument === "--baseline-repoatlas-revision") options.baselineRepoAtlas = value();
    else if (argument === "--baseline-execbook-revision") options.baselineExecbook = value();
    else if (argument === "--samples") options.samples = Number(value());
    else if (argument === "--workers") options.workers = Number(value());
    else if (argument === "--memory-budget") options.memoryBudget = Number(value());
    else if (argument === "--worker-memory") options.workerMemory = Number(value());
    else if (argument === "--timeout") options.timeout = Number(value());
    else if (argument === "--mode") options.mode = value();
    else if (argument === "--scenario") options.scenario = value();
    else if (argument === "--variant") options.variant = value();
    else if (argument === "--output") options.output = path.resolve(value());
    else if (argument === "--text-sample") options.textSample = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--keep") options.keep = true;
    else if (argument === "--no-keep") options.keep = false;
    else throw new Error(`Unknown argument: ${argument}`);
  }
  if (options.help) return options;
  assert.ok(Number.isInteger(options.samples) && options.samples > 0, "--samples must be a positive integer.");
  assert.ok(Number.isInteger(options.workers) && options.workers > 0, "--workers must be a positive integer.");
  assert.ok(Number.isInteger(options.memoryBudget) && Number.isInteger(options.workerMemory) && options.workerMemory > 0 && options.workerMemory <= options.memoryBudget,
    "Worker memory must be a positive integer within the memory budget.");
  assert.ok(Number.isInteger(options.timeout) && options.timeout > 0, "--timeout must be a positive integer.");
  assert.ok(["cold", "warm"].includes(options.mode), "--mode must be cold or warm.");
  assert.ok(["none", "leaf", "export"].includes(options.scenario), "--scenario must be none, leaf or export.");
  assert.ok(["both", "baseline", "candidate"].includes(options.variant), "--variant must be both, baseline or candidate.");
  assert.ok(options.output, "--output <path> is required.");
  return options;
}

function run(executable, args, cwd, options = {}) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", maxBuffer: 128 * 1024 * 1024,
    timeout: options.timeout ?? 900000,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout || "";
}

function git(repositoryPath, args, options = {}) {
  const result = spawnSync("git", args, { cwd: repositoryPath, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `git ${args.join(" ")} failed\n${result.stderr || result.stdout}`);
  return options.raw ? result.stdout : result.stdout.trim();
}

async function archive(repositoryPath, revision, destination) {
  fs.mkdirSync(destination, { recursive: true });
  if (revision !== "working-tree") {
    const source = spawn("git", ["archive", revision], { cwd: repositoryPath, stdio: ["ignore", "pipe", "inherit"] });
    const extractor = spawn("tar", ["-x", "-C", destination], { stdio: ["pipe", "ignore", "inherit"] });
    source.stdout.pipe(extractor.stdin);
    const statuses = await Promise.all([source, extractor].map((child) => new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (status) => resolve(status));
    })));
    assert.deepEqual(statuses, [0, 0], `Could not materialize ${revision} with git archive and tar.`);
    return { revision, dirty: false };
  }

  const head = git(repositoryPath, ["rev-parse", "HEAD"]);
  await archive(repositoryPath, head, destination);
  const patch = git(repositoryPath, ["diff", "--binary", "HEAD"], { raw: true });
  if (patch) {
    const applied = spawnSync("git", ["apply", "--binary", "-"], { cwd: destination, input: patch, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
    if (applied.error) throw applied.error;
    assert.equal(applied.status, 0, `Could not overlay working tree changes\n${applied.stderr}`);
  }
  const untracked = git(repositoryPath, ["ls-files", "--others", "--exclude-standard", "-z"], { raw: true });
  for (const relative of untracked.split("\0").filter(Boolean)) {
    const source = path.join(repositoryPath, relative);
    const target = path.join(destination, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const stat = fs.lstatSync(source);
    if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(source), target);
    else if (stat.isFile()) fs.copyFileSync(source, target);
  }
  return { revision: head, dirty: Boolean(patch || untracked) };
}

function pack(repoAtlasRoot, scratch) {
  return ["analyzer", "cli"].map((name) => {
    const packageRoot = path.join(repoAtlasRoot, "packages", name);
    const output = run(npm, ["pack", "--json", "--pack-destination", scratch], packageRoot);
    const metadata = JSON.parse(output)[0];
    const filename = path.join(scratch, metadata.filename);
    return { name, filename, sha256: sha256(fs.readFileSync(filename)), size: fs.statSync(filename).size };
  });
}

function processTreeRssKiB(rootPid) {
  if (process.platform !== "linux") return null;
  const entries = [];
  for (const name of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
      const close = stat.lastIndexOf(")");
      const fields = stat.slice(close + 2).split(" ");
      const status = fs.readFileSync(`/proc/${name}/status`, "utf8");
      const rss = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
      entries.push({ pid: Number(name), ppid: Number(fields[1]), rssKiB: Number(rss?.[1] ?? 0) });
    } catch { /* The process may exit between listing and reading /proc. */ }
  }
  const children = new Map();
  for (const entry of entries) children.set(entry.ppid, [...(children.get(entry.ppid) ?? []), entry]);
  const pending = [rootPid];
  let total = entries.find(({ pid }) => pid === rootPid)?.rssKiB ?? 0;
  while (pending.length) {
    for (const child of children.get(pending.pop()) ?? []) {
      total += Number.isFinite(child.rssKiB) ? child.rssKiB : 0;
      pending.push(child.pid);
    }
  }
  return total;
}

function runMeasured(executable, args, cwd, timeoutMs, reportPath, environment, acceptedStatuses = [0, 1]) {
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint();
    const child = spawn(executable, args, { cwd, env: environment, stdio: ["ignore", "pipe", "pipe"] });
    const stdout = [];
    const stderr = [];
    let timedOut = false;
    let peakTreeRssKiB = process.platform === "linux" ? 0 : null;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, timeoutMs);
    const sampler = peakTreeRssKiB === null ? null : setInterval(() => {
      peakTreeRssKiB = Math.max(peakTreeRssKiB, processTreeRssKiB(child.pid));
    }, 200);
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      clearInterval(sampler);
      const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
      const output = Buffer.concat(stdout).toString("utf8");
      const errorOutput = Buffer.concat(stderr).toString("utf8");
      if (timedOut || !acceptedStatuses.includes(status)) {
        return reject(new Error(`CLI ${timedOut ? `timed out after ${timeoutMs} ms` : `exited ${status ?? signal}`}: ${errorOutput.slice(0, 2000)}`));
      }
      if (reportPath) fs.writeFileSync(reportPath, output);
      let report = null;
      try { report = JSON.parse(output); } catch { /* Text samples have no JSON report. */ }
      resolve({ status, signal, timedOut, wallMs, peakTreeRssKiB, report, output,
        reportBytes: Buffer.byteLength(output), reportSha256: sha256(output), stderr: errorOutput });
    });
  });
}

const excludedReportPath = (pointer) => pointer === "$.performance" || pointer === "$.graph.cache" || pointer.startsWith("$.performance.") || pointer.startsWith("$.graph.cache.");

function compareReports(left, right, pointer = "$", differences = []) {
  if (excludedReportPath(pointer)) return differences;
  if (Object.is(left, right)) return differences;
  if (left && right && typeof left === "object" && typeof right === "object" && Array.isArray(left) === Array.isArray(right)) {
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
    for (const key of keys) compareReports(left[key], right[key], Array.isArray(left) ? `${pointer}[${key}]` : `${pointer}.${key}`, differences);
    return differences;
  }
  differences.push({ path: pointer, before: left, after: right });
  return differences;
}

function reportSummary(report) {
  if (!report) return null;
  const rules = {};
  for (const diagnostic of report.diagnostics ?? []) rules[diagnostic.ruleId] = (rules[diagnostic.ruleId] ?? 0) + 1;
  const statuses = {};
  for (const record of report.execution?.records ?? []) statuses[record.status] = (statuses[record.status] ?? 0) + 1;
  return { ok: report.ok, status: report.status, commandErrors: report.errors?.length ?? 0,
    summary: report.summary, counts: report.performance?.counts, diagnosticsByRule: rules, unknown: report.unknown?.length ?? 0,
    executionRecords: report.execution?.records?.length ?? 0, executionStatuses: statuses,
    evidenceFingerprint: report.evidenceFingerprint, freshness: report.freshness };
}

function prepareScenario(consumerRoot, scenario) {
  if (scenario === "none") return null;
  const file = "packages/library-domain/src/aim-mode.ts";
  const filename = path.join(consumerRoot, file);
  const source = fs.readFileSync(filename, "utf8");
  const original = scenario === "leaf" ? "return mode !== undefined;" : "requiresAimFocus(mode: AimMode | undefined): boolean {";
  const replacement = scenario === "leaf" ? "return typeof mode !== 'undefined';" : "requiresAimFocus(mode: AimMode | undefined): boolean | undefined {";
  assert.equal(source.split(original).length, 2, `Could not identify the ${scenario} change in ${file}.`);
  const updated = source.replace(original, replacement);
  fs.writeFileSync(filename, updated);
  if (scenario === "export") run(npm, ["run", "build", "--workspace", "@execbook/library-domain"], consumerRoot);
  return { file, scenario, sha256: sha256(updated) };
}

function cacheEnvironment(cacheRoot) {
  const analysis = path.join(cacheRoot, "analysis");
  const typecheck = path.join(cacheRoot, "typecheck");
  fs.mkdirSync(analysis, { recursive: true });
  fs.mkdirSync(typecheck, { recursive: true });
  return { ...process.env, CI: "1", NO_COLOR: "1",
    REPOATLAS_ANALYSIS_CACHE: analysis, REPOATLAS_TYPECHECK_CACHE: typecheck,
    npm_config_audit: "false", npm_config_fund: "false" };
}

async function prepareVariant({ label, repoAtlasRevision, execbookRevision, execbook, scratch, outputRoot, result }) {
  const variantRoot = path.join(scratch, label);
  const repoAtlasRoot = path.join(variantRoot, "repoatlas");
  const consumerRoot = path.join(variantRoot, "execbook");
  const repoAtlasSnapshot = await archive(repository, repoAtlasRevision, repoAtlasRoot);
  const execbookSnapshot = await archive(execbook, execbookRevision, consumerRoot);
  const artifacts = pack(repoAtlasRoot, variantRoot);
  const tarballDirectory = path.join(outputRoot + ".artifacts", "tarballs", label);
  fs.mkdirSync(tarballDirectory, { recursive: true });
  for (const artifact of artifacts) {
    const target = path.join(tarballDirectory, path.basename(artifact.filename));
    fs.copyFileSync(artifact.filename, target);
    artifact.reportPath = target;
  }
  run(npm, ["ci", "--no-audit", "--no-fund"], consumerRoot, { timeout: 1800000 });
  run(npm, ["install", "--no-save", "--no-package-lock", "--ignore-scripts", "--no-audit", "--no-fund",
    ...artifacts.map(({ filename }) => filename)], consumerRoot, { timeout: 900000 });
  run(npm, ["run", "build", "--workspace", "@execbook/game-server-protocol"], consumerRoot, { timeout: 1800000 });
  run(npm, ["run", "build:packages"], consumerRoot, { timeout: 1800000 });
  for (const workspace of ["companion-core", "desktop-contracts"]) {
    run(npm, ["run", "build", "--workspace", `@execbook/${workspace}`], consumerRoot, { timeout: 1800000 });
  }
  run(npm, ["run", "build:server"], consumerRoot, { timeout: 1800000 });
  const cli = path.join(consumerRoot, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  assert.ok(fs.existsSync(cli), "RepoAtlas CLI must resolve from its installed tarball.");
  const generalHelp = run(process.execPath, [cli, "--help"], consumerRoot);
  const fullOutput = generalHelp.includes("repoatlas help output");
  const analysisCache = path.join(variantRoot, "cache", "analysis");
  const cacheRoot = path.join(variantRoot, "cache");
  result.variants[label] = { repoatlas: repoAtlasSnapshot, execbook: execbookSnapshot,
    consumerLockSha256: sha256(fs.readFileSync(path.join(consumerRoot, "package-lock.json"))),
    artifactDirectory: tarballDirectory,
    artifacts: artifacts.map(({ name, sha256: digest, size, reportPath }) => ({ name, sha256: digest, size, reportPath })) };
  return { label, root: variantRoot, consumerRoot, cli, cacheRoot, analysisCache, fullOutput };
}

function cliArguments(variant, options) {
  return [variant.cli, "check", "--workers", String(options.workers), "--memory-budget", String(options.memoryBudget),
    "--worker-memory", String(options.workerMemory), "--timeout", String(options.timeout),
    "--analysis-cache", variant.analysisCache, "--format", "json", ...(variant.fullOutput ? ["--full"] : [])];
}

function verifyFullReport(measured, reportPath) {
  const { report } = measured;
  assert.ok(report?.scope?.full && report.freshness?.status === "current" && report.performance?.counts?.projects > 0,
    `Incomplete CLI analysis at ${reportPath}: ${JSON.stringify(report?.errors?.slice(0, 3) ?? measured.stderr)}`);
  const checkedProjects = new Set(report.execution.records.filter(({ ruleId, status }) =>
    ruleId === "TYPECHECK-001" && status === "completed").map(({ executor }) => executor.project));
  assert.equal(checkedProjects.size, report.performance.counts.projects,
    `TypeScript did not complete every project in ${reportPath}.`);
  assert.ok(!report.execution.records.some(({ status }) => ["timed-out", "cancelled"].includes(status)),
    `Incomplete provider execution in ${reportPath}.`);
  assert.equal(report.errors.length, 0, `Execution errors in ${reportPath}: ${JSON.stringify(report.errors.slice(0, 3))}`);
}

async function measureVariant(variant, options, reportDirectory, result) {
  fs.mkdirSync(path.dirname(variant.analysisCache), { recursive: true });
  let primeReport;
  let cacheBeforeEdit;
  if (options.mode === "warm") {
    const primePath = path.join(reportDirectory, `${variant.label}-warm-prime.json`);
    const prime = await runMeasured(process.execPath, cliArguments(variant, options), variant.consumerRoot,
      options.timeout + 60000, primePath, cacheEnvironment(variant.cacheRoot));
    verifyFullReport(prime, primePath);
    if (options.scenario === "none") primeReport = prime.report;
    else if (options.samples > 1) {
      cacheBeforeEdit = path.join(variant.root, "cache-before-edit");
      fs.cpSync(variant.cacheRoot, cacheBeforeEdit, { recursive: true });
    }
    result.variants[variant.label].warmPrime = { cliStatus: prime.status, wallSeconds: +(prime.wallMs / 1000).toFixed(3),
      peakTreeRssMiB: prime.peakTreeRssKiB === null ? null : +(prime.peakTreeRssKiB / 1024).toFixed(1),
      reportFile: primePath, reportSummary: reportSummary(prime.report) };
  }
  result.variants[variant.label].scenario = prepareScenario(variant.consumerRoot, options.scenario);
  result.samples[variant.label] = [];
  for (let index = 1; index <= options.samples; index += 1) {
    if (options.mode === "cold") fs.rmSync(variant.cacheRoot, { recursive: true, force: true });
    else if (index > 1 && cacheBeforeEdit) {
      fs.rmSync(variant.cacheRoot, { recursive: true, force: true });
      fs.cpSync(cacheBeforeEdit, variant.cacheRoot, { recursive: true });
    }
    const reportPath = path.join(reportDirectory, `${variant.label}-check-${index}.json`);
    const measured = await runMeasured(process.execPath, cliArguments(variant, options), variant.consumerRoot,
      options.timeout + 60000, reportPath, cacheEnvironment(variant.cacheRoot));
    verifyFullReport(measured, reportPath);
    const sample = { index, cliStatus: measured.status, wallSeconds: +(measured.wallMs / 1000).toFixed(3),
      peakTreeRssMiB: measured.peakTreeRssKiB === null ? null : +(measured.peakTreeRssKiB / 1024).toFixed(1),
      pollIntervalMs: 200, reportFile: reportPath, reportBytes: measured.reportBytes,
      reportSha256: measured.reportSha256, summary: reportSummary(measured.report) };
    result.samples[variant.label].push(sample);
    if (index === 1) {
      result._reports ??= {};
      result._reports[variant.label] = measured.report;
    }
    const reference = primeReport ?? result._reports[variant.label];
    if (reference !== measured.report) {
      const differences = compareReports(reference, measured.report);
      sample.referenceDifferenceCount = differences.length;
      if (differences.length) sample.referenceDifferences = differences.slice(0, 100);
    }
    writeResult(result, options.output, options.keep ? variant.root : null);
    process.stdout.write(`${variant.label} ${options.mode} sample ${index}: ${sample.wallSeconds}s, ${sample.peakTreeRssMiB ?? "n/a"} MiB, CLI ${sample.cliStatus}\n`);
  }
  const samples = result.samples[variant.label];
  const times = samples.map(({ wallSeconds }) => wallSeconds).sort((left, right) => left - right);
  const middle = Math.floor(times.length / 2);
  const median = times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2;
  result.variants[variant.label].timing = { medianSeconds: median,
    maximumSeconds: Math.max(...times), maximumPeakTreeRssMiB: Math.max(...samples.map(({ peakTreeRssMiB }) => peakTreeRssMiB ?? 0)) || null };
  if (options.mode === "warm" && options.scenario !== "none") {
    const reportPath = path.join(reportDirectory, `${variant.label}-changed-cold.json`);
    fs.rmSync(variant.cacheRoot, { recursive: true, force: true });
    const cold = await runMeasured(process.execPath, cliArguments(variant, options), variant.consumerRoot,
      options.timeout + 60000, reportPath, cacheEnvironment(variant.cacheRoot));
    verifyFullReport(cold, reportPath);
    const differences = compareReports(result._reports[variant.label], cold.report);
    result.variants[variant.label].changedCold = { reportPath, diagnosticsAndEvidenceMatch: differences.length === 0,
      cliStatus: cold.status, differences: differences.slice(0, 100), wallSeconds: +(cold.wallMs / 1000).toFixed(3) };
  }
  if (options.textSample) {
    const reportPath = path.join(reportDirectory, `${variant.label}-text.txt`);
    const measured = await runMeasured(process.execPath, [variant.cli, "check", "--format", "text"], variant.consumerRoot,
      options.timeout + 60000, reportPath, cacheEnvironment(variant.cacheRoot));
    result.variants[variant.label].textSample = { wallSeconds: +(measured.wallMs / 1000).toFixed(3),
      peakTreeRssMiB: measured.peakTreeRssKiB === null ? null : +(measured.peakTreeRssKiB / 1024).toFixed(1),
      exitStatus: measured.status, outputFile: reportPath, outputBytes: measured.reportBytes };
  }
  result.variants[variant.label].repeatParity = samples.every((sample) => !sample.referenceDifferenceCount) &&
    (result.variants[variant.label].changedCold?.diagnosticsAndEvidenceMatch ?? true);
}

function writeResult(result, filename, retainedScratch) {
  const stored = { ...result, ...(retainedScratch ? { scratch: retainedScratch } : {}) };
  delete stored._reports;
  fs.writeFileSync(filename, `${JSON.stringify(stored, null, 2)}\n`);
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write("Usage: node scripts/performance/execbook.mjs --output <report.json> [options]\n\n" +
      "Defaults compare pinned baseline revisions with the current working trees.\n" +
      "Options: --repoatlas-revision <revision|working-tree>, --execbook-revision <revision|working-tree>,\n" +
      "        --baseline-repoatlas-revision <revision>, --baseline-execbook-revision <revision>,\n" +
      "        --samples <count>, --workers <count>, --memory-budget <MiB>, --worker-memory <MiB>,\n" +
      "        --timeout <ms>, --mode cold|warm, --scenario none|leaf|export, --variant both|baseline|candidate, --text-sample, --keep.\n");
    return;
  }
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-execbook-performance-"));
  const reportDirectory = `${options.output}.artifacts`;
  fs.mkdirSync(path.dirname(options.output), { recursive: true });
  fs.mkdirSync(reportDirectory, { recursive: true });
  const result = { schema: "repoatlas.execbook-benchmark/v2", createdAt: new Date().toISOString(), options,
    revisions: { baseline: { repoatlas: options.baselineRepoAtlas, execbook: options.baselineExecbook },
      candidate: { repoatlas: options.repoAtlas, execbook: options.execbookRevision } },
    host: { platform: process.platform, architecture: process.arch, node: process.version,
      cpu: os.cpus()[0]?.model, logicalCPUs: os.cpus().length, totalMemoryGiB: +(os.totalmem() / 1024 ** 3).toFixed(1) },
    variants: {}, samples: {} };
  try {
    for (const [label, repoAtlasRevision, execbookRevision] of [
      ["baseline", options.baselineRepoAtlas, options.baselineExecbook], ["candidate", options.repoAtlas, options.execbookRevision],
    ]) {
      if (options.variant !== "both" && options.variant !== label) continue;
      const variant = await prepareVariant({ label, repoAtlasRevision, execbookRevision, execbook: options.execbook,
        scratch, outputRoot: options.output, result });
      await measureVariant(variant, options, reportDirectory, result);
      if (!options.keep) fs.rmSync(variant.root, { recursive: true, force: true });
    }
    if (options.variant === "both") {
      const differences = compareReports(result._reports.baseline, result._reports.candidate);
      result.reportDifferenceCount = differences.length;
      result.reportDifferences = differences.slice(0, 10000);
      result.reportDifferenceTruncated = differences.length > 10000;
      process.stdout.write(`Semantic report differences: ${result.reportDifferenceCount}${result.reportDifferenceTruncated ? " (first 10000 shown)" : ""}\n`);
    }
    delete result._reports;
    result.artifactsDirectory = reportDirectory;
    if (options.keep) result.scratch = scratch;
    fs.writeFileSync(options.output, `${JSON.stringify(result, null, 2)}\n`);
    if (Object.values(result.variants).some(({ repeatParity }) => !repeatParity)) process.exitCode = 1;
  } catch (error) {
    result.failure = error.message;
    result.scratch = scratch;
    delete result._reports;
    fs.writeFileSync(options.output, `${JSON.stringify(result, null, 2)}\n`);
    throw error;
  } finally {
    if (!options.keep) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
