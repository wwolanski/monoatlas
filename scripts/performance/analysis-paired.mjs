#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../..");
const defaultInventory = path.join(repositoryRoot, "scripts/baselines/analysis-parity-inventory.json");
const defaultTimeoutMs = 600_000;
const defaultCacheEnvironment = ["MONOATLAS_ANALYSIS_CACHE", "MONOATLAS_TYPECHECK_CACHE"];
const volatileKeyNames = new Set(["runId"]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const mib = (bytes) => Math.round(bytes / 1024 / 1024 * 100) / 100;

function parseArguments(argv) {
  const options = { inventory: defaultInventory, samples: 5, modes: ["cold", "warm"], projections: ["full", "projected"],
    timeoutMs: defaultTimeoutMs, repeatNoisy: 1, cases: [], requireCompleteInventory: false };
  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    const value = (name) => {
      const next = argv[index + 1];
      assert.ok(next && !next.startsWith("--"), `${name} requires a value.`);
      index += 1;
      return next;
    };
    if (option === "--help" || option === "-h") options.help = true;
    else if (option === "--baseline-cli") options.baselineCli = path.resolve(value(option));
    else if (option === "--candidate-cli") options.candidateCli = path.resolve(value(option));
    else if (option === "--baseline-root") options.baselineRoot = path.resolve(value(option));
    else if (option === "--candidate-root") options.candidateRoot = path.resolve(value(option));
    else if (option === "--output") options.output = path.resolve(value(option));
    else if (option === "--inventory") options.inventory = path.resolve(value(option));
    else if (option === "--workload-manifest") options.workloadManifest = path.resolve(value(option));
    else if (option === "--samples") options.samples = Number(value(option));
    else if (option === "--modes") options.modes = value(option).split(",");
    else if (option === "--projections") options.projections = value(option).split(",");
    else if (option === "--timeout") options.timeoutMs = Number(value(option));
    else if (option === "--repeat-noisy") options.repeatNoisy = Number(value(option));
    else if (option === "--case") options.cases.push(value(option));
    else if (option === "--baseline-revision") options.baselineRevision = value(option);
    else if (option === "--candidate-revision") options.candidateRevision = value(option);
    else if (option === "--baseline-analyzer-tarball") options.baselineAnalyzerTarball = path.resolve(value(option));
    else if (option === "--baseline-cli-tarball") options.baselineCliTarball = path.resolve(value(option));
    else if (option === "--candidate-analyzer-tarball") options.candidateAnalyzerTarball = path.resolve(value(option));
    else if (option === "--candidate-cli-tarball") options.candidateCliTarball = path.resolve(value(option));
    else if (option === "--baseline-web-dist") options.baselineWebDist = path.resolve(value(option));
    else if (option === "--candidate-web-dist") options.candidateWebDist = path.resolve(value(option));
    else if (option === "--require-complete-inventory") options.requireCompleteInventory = true;
    else if (option === "--no-noise-retry") options.repeatNoisy = 0;
    else throw new Error(`Unknown argument: ${option}`);
  }
  if (options.help) return options;
  assert.ok(Number.isInteger(options.samples) && options.samples > 0, "--samples must be a positive integer.");
  assert.ok(Number.isInteger(options.timeoutMs) && options.timeoutMs > 0, "--timeout must be a positive integer.");
  assert.ok(Number.isInteger(options.repeatNoisy) && options.repeatNoisy >= 0, "--repeat-noisy must be a non-negative integer.");
  assert.ok(options.modes.length && options.modes.every((mode) => ["cold", "warm"].includes(mode)), "--modes accepts cold,warm.");
  assert.ok(options.projections.length && options.projections.every((mode) => ["full", "projected"].includes(mode)),
    "--projections accepts full,projected.");
  assert.ok(options.output, "--output <path> is required.");
  for (const required of ["baselineCli", "candidateCli", "baselineRoot", "candidateRoot"]) {
    assert.ok(options[required], `--${required.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} is required.`);
  }
  return options;
}

function help() {
  process.stdout.write("Usage: node scripts/performance/analysis-paired.mjs --baseline-cli <matlas.js> --candidate-cli <matlas.js> " +
    "--baseline-root <fixture> --candidate-root <fixture> --output <report.json> [options]\n\n" +
    "Defaults: all frozen CLI selection cases, full and projected JSON, cold and warm caches, five paired samples.\n" +
    "Options: --inventory <file>, --workload-manifest <file>, --samples <n>, --modes cold,warm,\n" +
    "        --projections full,projected, --case <id> (repeatable), --timeout <ms>, --repeat-noisy <n>,\n" +
    "        --require-complete-inventory, --baseline-revision <id>, --candidate-revision <id>, optional package tarballs and web dist directories.\n" +
    "All roots and output must be outside shared source checkouts. Raw report artifacts stay beside --output.\n");
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

function readJson(filename) {
  return JSON.parse(fs.readFileSync(filename, "utf8"));
}

function git(root, args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (result.error || result.status !== 0) return null;
  return result.stdout.trim();
}

function revisionInfo(root, explicit) {
  const head = git(root, ["rev-parse", "HEAD"]);
  if (!head) return { revision: explicit ?? null, git: false, dirty: null, diffSha256: null };
  const diff = git(root, ["diff", "--binary", "HEAD"]);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return { revision: explicit ?? head, git: true,
    dirty: Boolean(diff || untracked), diffSha256: sha256(`${diff ?? ""}\0${untracked ?? ""}`) };
}

const ignoredDirectoryNames = new Set([".git", "node_modules"]);

function digestTree(root) {
  assert.ok(fs.statSync(root).isDirectory(), `Fixture root is not a directory: ${root}`);
  const entries = [];
  const visit = (directory, relative) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ignoredDirectoryNames.has(entry.name)) continue;
      const absolute = path.join(directory, entry.name);
      const child = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) visit(absolute, child);
      else if (entry.isFile()) entries.push({ path: child, size: fs.statSync(absolute).size, sha256: sha256(fs.readFileSync(absolute)) });
    }
  };
  visit(root, "");
  return { fileCount: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.size, 0),
    sha256: sha256(JSON.stringify(entries)), entries };
}

function describePackageArtifact(filename) {
  if (!filename) return null;
  assert.ok(fs.statSync(filename).isFile(), `Missing artifact: ${filename}`);
  const contents = fs.readFileSync(filename);
  return { file: filename, sizeBytes: contents.length, sha256: sha256(contents) };
}

function packageTreeBytes(cliPath) {
  let directory = path.dirname(cliPath);
  while (directory !== path.dirname(directory) && !fs.existsSync(path.join(directory, "package.json"))) directory = path.dirname(directory);
  const packageRoot = directory;
  const totals = { declarationsBytes: 0, mapsBytes: 0, files: 0 };
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const size = fs.statSync(absolute).size;
        totals.files += 1;
        if (/\.d\.(?:ts|mts|cts)$/.test(entry.name)) totals.declarationsBytes += size;
        if (/\.map$/.test(entry.name)) totals.mapsBytes += size;
      }
    }
  };
  visit(packageRoot);
  const manifest = fs.existsSync(path.join(packageRoot, "package.json")) ? readJson(path.join(packageRoot, "package.json")) : {};
  return { name: manifest.name ?? null, version: manifest.version ?? null, packageRoot, ...totals };
}

function walkFiles(directory, accept) {
  const result = [];
  if (!directory) return result;
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && accept(absolute)) result.push(absolute);
    }
  };
  visit(directory);
  return result.sort();
}

function webGzip(directory) {
  if (!directory) return null;
  assert.ok(fs.statSync(directory).isDirectory(), `Web dist is not a directory: ${directory}`);
  const files = walkFiles(directory, (filename) => /\.m?js$/i.test(filename)).map((filename) => {
    const bytes = fs.readFileSync(filename);
    return { file: path.relative(directory, filename).split(path.sep).join("/"), rawBytes: bytes.length,
      gzipBytes: gzipSync(bytes, { level: 9, mtime: 0 }).length, sha256: sha256(bytes) };
  });
  return { directory, jsFiles: files, gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0), rawBytes: files.reduce((sum, file) => sum + file.rawBytes, 0) };
}

function cacheEnvironment(directory) {
  const env = { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" };
  for (const key of defaultCacheEnvironment) {
    const target = path.join(directory, key.toLowerCase().replaceAll("_", "-"));
    fs.mkdirSync(target, { recursive: true });
    env[key] = target;
  }
  return env;
}

function processTreePids(rootPid) {
  if (process.platform !== "linux") return null;
  const found = new Set();
  const visit = (pid) => {
    if (found.has(pid)) return;
    found.add(pid);
    let children = "";
    try { children = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8"); } catch { return; }
    for (const value of children.trim().split(/\s+/).filter(Boolean)) visit(Number(value));
  };
  visit(rootPid);
  return [...found];
}

function processRssBytes(pid) {
  try {
    const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
    const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    return match ? Number(match[1]) * 1024 : 0;
  } catch { return 0; }
}

function processTreeRssBytes(rootPid) {
  const pids = processTreePids(rootPid);
  return pids ? pids.reduce((sum, pid) => sum + processRssBytes(pid), 0) : null;
}

function killOwnedTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, "SIGTERM");
    else child.kill("SIGTERM");
  } catch { /* The process may have exited between the state check and signal. */ }
  const timer = setTimeout(() => {
    try {
      if (process.platform !== "win32") process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch { /* The process may have exited during the grace period. */ }
  }, 100);
  timer.unref();
}

function runMeasured({ executable, args, cwd, environment, timeoutMs, reportPath, acceptedStatuses, rootPrefix }) {
  return new Promise((resolve, reject) => {
    const started = process.hrtime.bigint();
    const child = spawn(executable, args, { cwd, env: environment, stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32", windowsHide: true });
    const stdout = [];
    const stderr = [];
    const seenPids = new Set();
    let peakTreeRssBytes = process.platform === "linux" ? 0 : null;
    let sampleCount = 0;
    let timedOut = false;
    const sampleMemory = () => {
      if (peakTreeRssBytes === null || !child.pid) return;
      const pids = processTreePids(child.pid) ?? [];
      pids.forEach((pid) => seenPids.add(pid));
      peakTreeRssBytes = Math.max(peakTreeRssBytes, processTreeRssBytes(child.pid) ?? 0);
      sampleCount += 1;
    };
    sampleMemory();
    const sampler = setInterval(sampleMemory, 200);
    const timer = setTimeout(() => { timedOut = true; killOwnedTree(child); }, timeoutMs);
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (status, signal) => {
      clearTimeout(timer);
      clearInterval(sampler);
      sampleMemory();
      const wallMs = Number(process.hrtime.bigint() - started) / 1e6;
      const output = Buffer.concat(stdout).toString("utf8");
      const errorOutput = Buffer.concat(stderr).toString("utf8");
      const survivingPids = process.platform === "linux" ? [...seenPids].filter((pid) => pid !== child.pid && processRssBytes(pid) > 0) : null;
      const measured = { status, signal, timedOut, wallMs, peakTreeRssMiB: peakTreeRssBytes === null ? null : mib(peakTreeRssBytes),
        rssSamples: sampleCount, survivingDescendantPids: survivingPids, report: null, output,
        reportBytes: Buffer.byteLength(output), reportSha256: sha256(output), stderr: errorOutput,
        stderrBytes: Buffer.byteLength(errorOutput), stderrSha256: sha256(errorOutput) };
      if (reportPath) {
        fs.mkdirSync(path.dirname(reportPath), { recursive: true });
        fs.writeFileSync(reportPath, output, { mode: 0o600 });
        measured.reportPath = reportPath;
      }
      try { measured.report = JSON.parse(output); } catch { /* Invalid-argument and text cases may not return JSON. */ }
      if (measured.report && rootPrefix) measured.rootPrefix = rootPrefix;
      measured.acceptedExit = acceptedStatuses.includes(status);
      if (timedOut) measured.invalidReason = `timeout after ${timeoutMs} ms`;
      else if (!measured.acceptedExit) measured.invalidReason = `exit ${status ?? signal}`;
      else if (survivingPids?.length) measured.invalidReason = `surviving descendants: ${survivingPids.join(",")}`;
      resolve(measured);
    });
  });
}

function normalizeForComparison(value, roots, stageAliases = {}, key = "", pointer = "$") {
  if (volatileKeyNames.has(key)) return undefined;
  if (pointer === "$.performance" || pointer.startsWith("$.performance.") || pointer === "$.graph.cache" || pointer.startsWith("$.graph.cache.")) {
    return undefined;
  }
  if (typeof value === "string") {
    if ((key === "stage" || key === "stageId") && stageAliases[value]) return stageAliases[value];
    let result = value;
    for (const root of roots) {
      const variants = new Set([root, root.replaceAll("\\", "/"), root.replaceAll("/", "\\")]);
      for (const variant of variants) {
        if (!variant) continue;
        if (result === variant) result = "<fixture-root>";
        for (const separator of new Set([path.sep, "/", "\\"])) {
          result = result.split(`${variant}${separator}`).join(`<fixture-root>${separator}`);
        }
      }
    }
    return result;
  }
  if (Array.isArray(value)) return value.map((entry, index) => normalizeForComparison(entry, roots, stageAliases, String(index), `${pointer}[${index}]`));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().flatMap((childKey) => {
      const normalized = normalizeForComparison(value[childKey], roots, stageAliases, childKey, `${pointer}.${childKey}`);
      return normalized === undefined ? [] : [[childKey, normalized]];
    }));
  }
  return value;
}

function firstDifferences(left, right, pointer = "$", differences = [], max = 500) {
  if (differences.length >= max || Object.is(left, right)) return differences;
  if (left && right && typeof left === "object" && typeof right === "object" && Array.isArray(left) === Array.isArray(right)) {
    const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
    for (const key of keys) firstDifferences(left[key], right[key], Array.isArray(left) ? `${pointer}[${key}]` : `${pointer}.${key}`, differences, max);
    return differences;
  }
  const clip = (value) => {
    const text = JSON.stringify(value);
    return text?.length > 500 ? `${text.slice(0, 500)}…` : value;
  };
  differences.push({ path: pointer, before: clip(left), after: clip(right) });
  return differences;
}

function reportSummary(report) {
  if (!report || typeof report !== "object") return null;
  // Projected output contains bounded previews. Use its explicit totals and
  // preserve the wire version as well as the version of the original report.
  if (report.apiVersion === "monoatlas.output-overview/v1") {
    const overview = report.overview;
    if (!overview || typeof overview !== "object") return null;
    return {
      apiVersion: report.sourceVersion, projectionVersion: report.apiVersion,
      command: report.command, status: overview.status, ok: overview.ok,
      freshness: overview.freshness, scope: overview.scope,
      diagnostics: overview.summary?.problems ?? null, errors: overview.errorCount ?? null,
      unknown: overview.unknownCount ?? null, executionRecords: overview.execution?.count ?? null,
      recordOutcomes: overview.execution?.outcomes ?? null, stageIds: [],
    };
  }
  const records = report.execution?.records ?? [];
  const recordStatuses = Object.fromEntries([...new Set(records.map(({ status }) => status).filter(Boolean))].sort()
    .map((status) => [status, records.filter((record) => record.status === status).length]));
  const observedStages = [...new Set(records.map((record) => record.stage ?? record.stageId).filter((stage) => typeof stage === "string"))].sort();
  return {
    apiVersion: report.apiVersion ?? null,
    command: report.command ?? null,
    status: report.status ?? null,
    ok: report.ok ?? null,
    freshness: report.freshness ?? null,
    scope: report.scope ?? null,
    diagnostics: report.diagnostics?.length ?? null,
    errors: report.errors?.length ?? null,
    unknown: report.unknown?.length ?? null,
    executionRecords: records.length,
    recordsWithUnknownCoverage: records.filter(({ scope }) => scope?.coverage === "unknown").length,
    recordStatuses,
    stageIds: observedStages,
    evidenceFingerprint: report.evidenceFingerprint ?? null,
    toolchain: report.toolchain ?? null,
    graphCache: report.graph?.cache ?? null,
    performance: report.performance ? {
      resources: report.performance.resources ?? null,
      counts: report.performance.counts ?? null,
      inputFingerprint: report.performance.inputFingerprint ?? null,
      cache: report.performance.cache ?? null,
      cacheHits: report.performance.cacheHits ?? null,
      stages: report.performance.stages?.map(({ name }) => name) ?? null,
    } : null,
  };
}

function dependencyManifest(cliPath, packageName) {
  try {
    const require = createRequire(cliPath);
    const entry = require.resolve(packageName);
    let directory = path.dirname(entry);
    while (directory !== path.dirname(directory)) {
      const manifestPath = path.join(directory, "package.json");
      if (fs.existsSync(manifestPath)) {
        const manifest = readJson(manifestPath);
        if (manifest.name === packageName) return { root: directory, manifest };
      }
      directory = path.dirname(directory);
    }
  } catch { /* The package may be available only from a consumer-side workspace link. */ }
  return null;
}

function packageDetails(cliPath) {
  const cli = packageTreeBytes(cliPath);
  const analyzerDependency = dependencyManifest(cliPath, "@monoatlas/analyzer");
  const analyzer = analyzerDependency ? packageTreeBytes(path.join(analyzerDependency.root, "package.json")) : null;
  return { cli, analyzer };
}

function statistics(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1), range: sorted.at(-1) - sorted[0] };
}

function noiseRatio(stat) {
  if (!stat || stat.median <= 0) return stat?.range > 0 ? Infinity : 0;
  return stat.range / stat.median;
}

function regression(before, after, percent, minimum) {
  if (!before || !after) return { evaluated: false, withinBudget: null, allowedIncrease: null, delta: null };
  const allowedIncrease = Math.max(before.median * percent / 100, minimum);
  const delta = after.median - before.median;
  return { evaluated: true, withinBudget: delta <= allowedIncrease, allowedIncrease, delta };
}

function artifactSizeComparison(installations, inventory) {
  const baseline = installations.baseline.artifacts;
  const candidate = installations.candidate.artifacts;
  const pairBytes = (entry) => entry.analyzerTarball && entry.cliTarball
    ? entry.analyzerTarball.sizeBytes + entry.cliTarball.sizeBytes : null;
  const baselinePairBytes = pairBytes(baseline);
  const candidatePairBytes = pairBytes(candidate);
  const packagePair = baselinePairBytes === null || candidatePairBytes === null ? { status: "unavailable" }
    : { status: "measured", baselineBytes: baselinePairBytes, candidateBytes: candidatePairBytes,
      deltaBytes: candidatePairBytes - baselinePairBytes,
      deltaPercent: baselinePairBytes ? (candidatePairBytes - baselinePairBytes) / baselinePairBytes * 100 : null,
      reviewAbovePercent: inventory.measurement.packagePairSizeReviewPercent };
  const baselineWebBytes = baseline.webGzip?.gzipBytes ?? null;
  const candidateWebBytes = candidate.webGzip?.gzipBytes ?? null;
  const webGzip = baselineWebBytes === null || candidateWebBytes === null ? { status: "unavailable" }
    : { status: "measured", baselineBytes: baselineWebBytes, candidateBytes: candidateWebBytes,
      deltaBytes: candidateWebBytes - baselineWebBytes,
      deltaPercent: baselineWebBytes ? (candidateWebBytes - baselineWebBytes) / baselineWebBytes * 100 : null,
      reviewAbovePercent: inventory.measurement.webGzipReviewPercent };
  return { packagePair, webGzip,
    packagePairReviewRequired: packagePair.status === "measured" && packagePair.deltaPercent > packagePair.reviewAbovePercent,
    webGzipReviewRequired: webGzip.status === "measured" && webGzip.deltaPercent > webGzip.reviewAbovePercent };
}

function packageManagerVersion() {
  const executable = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(executable, ["--version"], { encoding: "utf8", timeout: 10_000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

function cgroupLimits() {
  const read = (filename) => {
    try { return fs.readFileSync(filename, "utf8").trim(); } catch { return null; }
  };
  return {
    memoryMax: read("/sys/fs/cgroup/memory.max") ?? read("/sys/fs/cgroup/memory/memory.limit_in_bytes"),
    cpuMax: read("/sys/fs/cgroup/cpu.max") ?? read("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"),
    cpuset: read("/sys/fs/cgroup/cpuset.cpus.effective") ?? read("/sys/fs/cgroup/cpuset/cpuset.cpus"),
  };
}

function defaultWorkloads(inventory) {
  return inventory.selectionCases.filter(({ runCli }) => runCli).map((testCase) => ({
    id: testCase.id,
    command: testCase.command,
    args: [testCase.command, ...testCase.args],
    expectedExitCodes: [0],
    expected: { exitCode: 0, apiVersion: "monoatlas.analysis/v2", freshnessStatus: "current", scopeFull: true, errorCount: 0 },
  }));
}

function loadWorkloads(options, inventory) {
  let workloads = defaultWorkloads(inventory);
  if (options.workloadManifest) {
    const manifest = readJson(options.workloadManifest);
    assert.equal(manifest.schema, "monoatlas.analysis-paired-workloads/v1", "Unsupported paired workload manifest schema.");
    workloads = manifest.cases;
    options.stageAliases = manifest.stageAliases ?? {};
  }
  assert.ok(Array.isArray(workloads) && workloads.length, "Workload manifest must contain a non-empty cases array.");
  const knownCommands = new Set([...inventory.commands.map(({ id }) => id), "inspect", "context", "browser-import",
    ...inventory.performanceWorkloads.map(({ id }) => id)]);
  const baselineStageIds = new Set(inventory.stages.map(({ id }) => id));
  for (const [candidateStage, baselineStage] of Object.entries(options.stageAliases ?? {})) {
    assert.ok(candidateStage && baselineStageIds.has(baselineStage), `Invalid candidate stage alias ${candidateStage} -> ${baselineStage}.`);
  }
  const seen = new Set();
  const result = workloads.map((workload) => {
    assert.ok(workload && typeof workload.id === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(workload.id), "Each workload needs a stable id.");
    assert.ok(!seen.has(workload.id), `Duplicate workload ID: ${workload.id}`);
    seen.add(workload.id);
    assert.ok(Array.isArray(workload.args) && workload.args.every((arg) => typeof arg === "string"), `${workload.id} args must be strings.`);
    const command = workload.command ?? workload.args[0];
    assert.ok(knownCommands.has(command), `${workload.id} uses unmapped command ${command}.`);
    if (workload.kind === "process") {
      assert.ok(typeof workload.executable === "string" && workload.executable, `${workload.id} process needs executable.`);
    } else {
      assert.ok(!workload.args.some((arg) => ["--format", "--full", "--output"].includes(arg)),
        `${workload.id} must set presentation through the runner, not its args.`);
      assert.ok(!workload.args.includes("--analysis-cache"), `${workload.id} cache path is managed by the runner.`);
    }
    assert.ok(Array.isArray(workload.expectedExitCodes ?? [0, 1]) && (workload.expectedExitCodes ?? [0, 1]).every(Number.isInteger),
      `${workload.id} expectedExitCodes must be integer values.`);
    return { expectedExitCodes: [0, 1], ...workload, command };
  });
  if (options.cases.length) {
    const wanted = new Set(options.cases);
    for (const id of wanted) assert.ok(seen.has(id), `Unknown --case ${id}.`);
    return result.filter(({ id }) => wanted.has(id));
  }
  return result;
}

function optionalExpectedCheck(sample, expected, label) {
  if (!expected) return;
  if (expected.exitCode !== undefined) assert.equal(sample.exitCode, expected.exitCode, `${label} exit code`);
  if (expected.status !== undefined) assert.equal(sample.reportSummary?.status, expected.status, `${label} report status`);
  if (expected.apiVersion !== undefined) assert.equal(sample.reportSummary?.apiVersion, expected.apiVersion, `${label} report API`);
  if (expected.ok !== undefined) assert.equal(sample.reportSummary?.ok, expected.ok, `${label} report ok`);
  if (expected.freshnessStatus !== undefined) assert.equal(sample.reportSummary?.freshness?.status, expected.freshnessStatus, `${label} freshness`);
  if (expected.scopeFull !== undefined) assert.equal(sample.reportSummary?.scope?.full, expected.scopeFull, `${label} full scope`);
  if (expected.errorCount !== undefined) assert.equal(sample.reportSummary?.errors, expected.errorCount, `${label} error count`);
  if (expected.diagnosticCount !== undefined) assert.equal(sample.reportSummary?.diagnostics, expected.diagnosticCount, `${label} diagnostic count`);
}

async function runOne({ variant, workload, mode, projection, cacheRoot, timeoutMs, artifactsDirectory, sampleId, warmup = false }) {
  const root = workload[`${variant.label}Root`] ?? variant.root;
  const cacheDirectory = path.join(cacheRoot, variant.label);
  const environment = cacheEnvironment(cacheDirectory);
  const presentation = ["--format", "json", ...(projection === "full" ? ["--full"] : [])];
  const isProcess = workload.kind === "process";
  const executable = isProcess ? workload.executable : process.execPath;
  const cacheArgument = ["check", "lint", "repo", "typecheck", "dead-code"].includes(workload.command)
    ? ["--analysis-cache", environment.MONOATLAS_ANALYSIS_CACHE] : [];
  const args = isProcess ? workload.args : [variant.cli, ...workload.args, ...cacheArgument, ...presentation];
  const artifactName = [workload.id, projection, mode, sampleId, variant.label, warmup ? "warmup" : "report"]
    .map((entry) => entry.replace(/[^a-zA-Z0-9._-]/g, "_"))
    .join("-") + ".json";
  const reportPath = path.join(artifactsDirectory, "reports", artifactName);
  const measured = await runMeasured({ executable, args, cwd: root, environment, timeoutMs,
    reportPath, acceptedStatuses: workload.expectedExitCodes, rootPrefix: root });
  const report = measured.report;
  const summary = reportSummary(report);
  if (summary) {
    const unknownStages = summary.stageIds.filter((stage) => !variant.stageIds.has(stage) && !variant.stageAliases?.[stage]);
    if (unknownStages.length) measured.invalidReason = `unmapped observed stage IDs: ${unknownStages.join(",")}`;
  }
  const roots = [workload.baselineRoot ?? variant.baselineRoot, workload.candidateRoot ?? variant.candidateRoot].filter(Boolean);
  const normalized = report ? normalizeForComparison(report, roots, variant.stageAliases) : measured.output.replaceAll(root, "<fixture-root>");
  const canonical = JSON.stringify(normalized);
  const sample = {
    variant: variant.label,
    workload: workload.id,
    command: [executable, ...args],
    cwd: root,
    mode,
    projection,
    warmup,
    exitCode: measured.status,
    signal: measured.signal,
    timeout: measured.timedOut,
    acceptedExit: measured.acceptedExit,
    invalidReason: measured.invalidReason ?? null,
    wallMs: measured.wallMs,
    peakTreeRssMiB: measured.peakTreeRssMiB,
    rssSamplesAt200ms: measured.rssSamples,
    survivingDescendantPids: measured.survivingDescendantPids,
    reportBytes: measured.reportBytes,
    reportSha256: measured.reportSha256,
    stderrBytes: measured.stderrBytes,
    stderrSha256: measured.stderrSha256,
    stderrPreview: measured.invalidReason ? measured.stderr.slice(0, 2000) : undefined,
    reportPath: measured.reportPath,
    stageAliases: variant.stageAliases,
    reportSummary: summary,
    semanticSha256: sha256(canonical),
    semanticJSON: canonical,
    expected: workload.expected?.[variant.label] ?? workload.expected,
  };
  optionalExpectedCheck(sample, sample.expected, `${variant.label}/${workload.id}/${projection}`);
  return sample;
}

function publicSample(sample) {
  const result = { ...sample };
  delete result.semanticJSON;
  return result;
}

function compareSamplePair(baseline, candidate) {
  const left = baseline.semanticJSON ? JSON.parse(baseline.semanticJSON) : baseline.output;
  const right = candidate.semanticJSON ? JSON.parse(candidate.semanticJSON) : candidate.output;
  let differences = [];
  if (baseline.semanticSha256 !== candidate.semanticSha256 || baseline.exitCode !== candidate.exitCode || baseline.signal !== candidate.signal) {
    differences = firstDifferences({ exitCode: baseline.exitCode, signal: baseline.signal, report: left },
      { exitCode: candidate.exitCode, signal: candidate.signal, report: right });
  }
  return { semanticStatus: differences.length ? "different" : "same", differenceCount: differences.length,
    differences, baselineFingerprint: baseline.reportSummary?.evidenceFingerprint ?? null,
    candidateFingerprint: candidate.reportSummary?.evidenceFingerprint ?? null };
}

async function measureSeries({ workload, projection, mode, attempt, variants, options, artifactsDirectory }) {
  const loadAverageBefore = os.loadavg();
  const seriesRoot = path.join(artifactsDirectory, "cache", workload.id, projection, mode, `series-${attempt}`);
  const priming = {};
  const warmupOrder = attempt % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
  for (const label of warmupOrder) {
    const cacheRoot = mode === "warm" ? path.join(seriesRoot, "warm-cache") : path.join(seriesRoot, "discarded-warmup");
    priming[label] = await runOne({ variant: variants[label], workload, mode, projection, cacheRoot,
      timeoutMs: options.timeoutMs, artifactsDirectory, sampleId: `series-${attempt}`, warmup: true });
  }

  const pairs = [];
  const firstSignature = {};
  for (let index = 0; index < options.samples; index += 1) {
    const order = index % 2 === 0 ? ["baseline", "candidate"] : ["candidate", "baseline"];
    const observed = {};
    for (const label of order) {
      const cacheRoot = mode === "warm"
        ? path.join(seriesRoot, "warm-cache")
        : path.join(seriesRoot, "cold-samples", String(index));
      observed[label] = await runOne({ variant: variants[label], workload, mode, projection, cacheRoot,
        timeoutMs: options.timeoutMs, artifactsDirectory, sampleId: `series-${attempt}-sample-${index + 1}` });
      if (firstSignature[label] === undefined) firstSignature[label] = observed[label].semanticSha256;
      else if (firstSignature[label] !== observed[label].semanticSha256) {
        observed[label].invalidReason ??= "semantic output changed between samples for identical inputs";
      }
    }
    const comparison = compareSamplePair(observed.baseline, observed.candidate);
    pairs.push({ index: index + 1, order, baseline: publicSample(observed.baseline), candidate: publicSample(observed.candidate), comparison });
  }

  const metrics = (label, field) => statistics(pairs.map(({ [label]: sample }) => sample[field]).filter(Number.isFinite));
  const baseline = { durationMs: metrics("baseline", "wallMs"), peakTreeRssMiB: metrics("baseline", "peakTreeRssMiB") };
  const candidate = { durationMs: metrics("candidate", "wallMs"), peakTreeRssMiB: metrics("candidate", "peakTreeRssMiB") };
  const noise = Object.fromEntries(["baseline", "candidate"].map((label) => [label, {
    durationRatio: noiseRatio((label === "baseline" ? baseline : candidate).durationMs),
    peakTreeRssRatio: noiseRatio((label === "baseline" ? baseline : candidate).peakTreeRssMiB),
  }]));
  const noisy = Object.values(noise).some(({ durationRatio, peakTreeRssRatio }) =>
    durationRatio > options.parityInventory.measurement.noiseRangePercent / 100 || peakTreeRssRatio > options.parityInventory.measurement.noiseRangePercent / 100);
  const invalid = pairs.flatMap(({ baseline: before, candidate: after }) => [before, after])
    .filter(({ invalidReason }) => invalidReason).map(({ variant, workload: id, invalidReason }) => ({ variant, workload: id, reason: invalidReason }));
  const durationBudget = regression(baseline.durationMs, candidate.durationMs,
    options.parityInventory.measurement.durationRegression.percent, options.parityInventory.measurement.durationRegression.minimumMs);
  const memoryBudget = regression(baseline.peakTreeRssMiB, candidate.peakTreeRssMiB,
    options.parityInventory.measurement.peakTreeRssRegression.percent, options.parityInventory.measurement.peakTreeRssRegression.minimumMiB);
  return {
    attempt,
    workload: workload.id,
    args: workload.args,
    projection,
    mode,
    warmupOrder,
    loadAverage: { before: loadAverageBefore, after: os.loadavg() },
    untimedWarmup: { baseline: publicSample(priming.baseline), candidate: publicSample(priming.candidate) },
    baseline,
    candidate,
    noise,
    noisy,
    invalid,
    budgets: { durationMs: durationBudget, peakTreeRssMiB: memoryBudget },
    pairs,
  };
}

async function measureWorkload({ workload, projection, mode, variants, options, artifactsDirectory }) {
  const series = [];
  let final;
  const maxAttempts = 1 + (options.repeatNoisy ?? 0);
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    final = await measureSeries({ workload, projection, mode, attempt, variants, options, artifactsDirectory });
    series.push(final);
    if (!final.noisy || attempt === maxAttempts) break;
  }
  const finalSeries = final;
  const persistentNoise = Boolean(finalSeries.noisy);
  const priorNoiseRepeated = Boolean(series.length > 1);
  return {
    workload: workload.id,
    command: workload.command,
    args: workload.args,
    projection,
    mode,
    attempts: series,
    selectedAttempt: finalSeries.attempt,
    repeatedForNoise: priorNoiseRepeated,
    persistentNoise,
    semanticDifferencePairs: finalSeries.pairs.filter(({ comparison }) => comparison.semanticStatus !== "same").length,
    invalidSamples: finalSeries.invalid,
    regressionBudgets: finalSeries.budgets,
  };
}

function installation(label, cliPath, options) {
  const artifacts = label === "baseline"
    ? { analyzerTarball: options.baselineAnalyzerTarball, cliTarball: options.baselineCliTarball, webDist: options.baselineWebDist }
    : { analyzerTarball: options.candidateAnalyzerTarball, cliTarball: options.candidateCliTarball, webDist: options.candidateWebDist };
  const details = packageDetails(cliPath);
  return {
    revision: revisionInfo(label === "baseline" ? options.baselineRoot : options.candidateRoot,
      label === "baseline" ? options.baselineRevision : options.candidateRevision),
    cli: cliPath,
    packages: details,
    artifacts: {
      analyzerTarball: describePackageArtifact(artifacts.analyzerTarball),
      cliTarball: describePackageArtifact(artifacts.cliTarball),
      webGzip: webGzip(artifacts.webDist),
    },
  };
}

function coverage(inventory, workloads) {
  const ids = new Set(workloads.map(({ id }) => id));
  const required = inventory.performanceWorkloads.map(({ id }) => id);
  const requiredCommandIds = inventory.selectionCases.filter(({ runCli }) => runCli).map(({ id }) => id);
  const requiredG0Cases = inventory.requiredCases.map(({ id }) => id);
  const requiredReleaseCases = inventory.releaseEvidenceCases;
  return {
    frozenPerformanceWorkloads: required,
    missingPerformanceWorkloads: required.filter((id) => !ids.has(id)),
    frozenSelectorWorkloads: requiredCommandIds,
    missingSelectorWorkloads: requiredCommandIds.filter((id) => !ids.has(id)),
    frozenG0Cases: requiredG0Cases,
    missingG0Cases: requiredG0Cases.filter((id) => !ids.has(id)),
    frozenReleaseEvidenceCases: requiredReleaseCases,
    missingReleaseEvidenceCases: requiredReleaseCases.filter((id) => !ids.has(id)),
  };
}

function outputIsWithinRoot(output, root) {
  const relative = path.relative(root, output);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

async function main() {
  const parsed = parseArguments(process.argv.slice(2));
  if (parsed.help) { help(); return; }
  const inventory = readJson(parsed.inventory);
  assert.equal(inventory.schema, "monoatlas.analysis-parity-inventory/v1", "Unsupported parity inventory.");
  const options = { ...parsed, baselineRevision: parsed.baselineRevision ?? inventory.baseline.revision, parityInventory: inventory };
  const workloads = loadWorkloads(options, inventory);
  const inventoryCoverage = coverage(inventory, workloads);
  const output = options.output;
  const artifactsDirectory = `${output}.artifacts`;
  assert.ok(!fs.existsSync(output), `Output already exists: ${output}`);
  assert.ok(!fs.existsSync(artifactsDirectory), `Artifacts directory already exists: ${artifactsDirectory}`);

  for (const root of [options.baselineRoot, options.candidateRoot]) {
    assert.ok(fs.existsSync(root) && fs.statSync(root).isDirectory(), `Missing fixture root: ${root}`);
    assert.ok(!outputIsWithinRoot(output, root) && !outputIsWithinRoot(artifactsDirectory, root),
      "Keep output and scratch artifacts outside analyzed roots.");
  }
  assert.ok(fs.existsSync(options.baselineCli) && fs.statSync(options.baselineCli).isFile(), `Missing baseline CLI: ${options.baselineCli}`);
  assert.ok(fs.existsSync(options.candidateCli) && fs.statSync(options.candidateCli).isFile(), `Missing candidate CLI: ${options.candidateCli}`);
  assert.notEqual(fs.realpathSync(options.baselineRoot), fs.realpathSync(options.candidateRoot), "Use two disposable fixture roots.");

  const baselineFixture = digestTree(options.baselineRoot);
  const candidateFixture = digestTree(options.candidateRoot);
  assert.equal(baselineFixture.sha256, candidateFixture.sha256,
    "Baseline and candidate fixtures must have identical tracked input content before measurement.");
  fs.mkdirSync(artifactsDirectory, { recursive: true, mode: 0o700 });
  const revision = {
    baseline: installation("baseline", options.baselineCli, options),
    candidate: installation("candidate", options.candidateCli, options),
  };
  assert.notEqual(fs.realpathSync(revision.baseline.packages.cli.packageRoot),
    fs.realpathSync(revision.candidate.packages.cli.packageRoot), "Baseline and candidate CLI packages resolve to the same installation.");
  assert.ok(revision.baseline.packages.analyzer && revision.candidate.packages.analyzer,
    "Both installations must resolve @monoatlas/analyzer from their own package tree.");
  assert.notEqual(fs.realpathSync(revision.baseline.packages.analyzer.packageRoot),
    fs.realpathSync(revision.candidate.packages.analyzer.packageRoot),
    "Baseline and candidate @monoatlas/analyzer resolve to the same installation; isolate node_modules/@monoatlas first.");
  const sizeComparison = artifactSizeComparison(revision, inventory);
  const stageIds = new Set(inventory.stages.map(({ id }) => id));
  const variants = {
    baseline: { label: "baseline", cli: options.baselineCli, root: options.baselineRoot, baselineRoot: options.baselineRoot,
      candidateRoot: options.candidateRoot, stageIds, stageAliases: {} },
    candidate: { label: "candidate", cli: options.candidateCli, root: options.candidateRoot, baselineRoot: options.baselineRoot,
      candidateRoot: options.candidateRoot, stageIds, stageAliases: options.stageAliases ?? {} },
  };
  const report = {
    schema: "monoatlas.analysis-paired-benchmark/v1",
    createdAt: new Date().toISOString(),
    baselineInventory: { revision: inventory.baseline.revision, path: options.inventory, sha256: sha256(fs.readFileSync(options.inventory)) },
    options: { samples: options.samples, modes: options.modes, projections: options.projections, timeoutMs: options.timeoutMs,
      repeatNoisy: options.repeatNoisy, requireCompleteInventory: options.requireCompleteInventory,
      cases: options.cases, workloadManifest: options.workloadManifest ?? null },
    host: {
      platform: process.platform,
      architecture: process.arch,
      osRelease: os.release(),
      cpuModel: os.cpus()[0]?.model ?? null,
      cpuCount: os.cpus().length,
      totalMemoryBytes: os.totalmem(),
      cgroup: cgroupLimits(),
      node: process.version,
      npm: packageManagerVersion(),
      loadAverage: os.loadavg(),
      processTreeRssMetric: process.platform === "linux" ? "sum of sampled /proc VmRSS for child process tree" : "unavailable on this host",
    },
    installations: revision,
    artifactSizeComparison: sizeComparison,
    fixture: { baseline: baselineFixture, candidate: candidateFixture, identical: true },
    workloads: workloads.map(({ id, command, args, expectedExitCodes }) => ({ id, command, args, expectedExitCodes })),
    inventoryCoverage,
    measurements: [],
    limitations: [
      "Process-tree RSS sampling uses Linux /proc; other hosts report it unavailable.",
      "The runner records fingerprints emitted by each artifact and leaves changes visible; fingerprint internals are not recomputed by a separate implementation.",
      "Tracing sink, stalled sink, process-tree termination on macOS/Windows, build/release workflows, rollback rehearsal, and independent review require their own workload or release receipt.",
      "Raw command reports are written under the private artifact directory and must not be copied to public logs.",
    ],
  };
  writeJson(path.join(artifactsDirectory, "run.json"), { schema: "monoatlas.analysis-paired-run/v1", startedAt: report.createdAt,
    commands: [], status: "running" });
  const selectedCases = [];
  for (const workload of workloads) {
    const baseRoot = workload.baselineRoot ? path.resolve(path.dirname(options.workloadManifest ?? output), workload.baselineRoot) : options.baselineRoot;
    const candRoot = workload.candidateRoot ? path.resolve(path.dirname(options.workloadManifest ?? output), workload.candidateRoot) : options.candidateRoot;
    assert.ok(fs.existsSync(baseRoot) && fs.existsSync(candRoot), `Missing workload roots for ${workload.id}.`);
    const baseDigest = digestTree(baseRoot);
    const candDigest = digestTree(candRoot);
    assert.equal(baseDigest.sha256, candDigest.sha256, `Fixture inputs differ for workload ${workload.id}.`);
    const configuredWorkload = { ...workload, baselineRoot: baseRoot, candidateRoot: candRoot };
    for (const projection of options.projections) {
      for (const mode of options.modes) {
        const measured = await measureWorkload({ workload: configuredWorkload, projection, mode, variants, options, artifactsDirectory });
        report.measurements.push(measured);
        selectedCases.push({ workload: workload.id, projection, mode, status: measured.invalidSamples.length || measured.persistentNoise ? "blocked" : "measured" });
        writeJson(path.join(artifactsDirectory, "run.json"), {
          schema: "monoatlas.analysis-paired-run/v1", startedAt: report.createdAt, updatedAt: new Date().toISOString(),
          status: "running", completedMeasurements: report.measurements.length, totalMeasurements: workloads.length * options.projections.length * options.modes.length,
          commands: selectedCases,
        });
      }
    }
  }
  const finalBaseline = digestTree(options.baselineRoot);
  const finalCandidate = digestTree(options.candidateRoot);
  report.fixture.after = { baseline: finalBaseline, candidate: finalCandidate };
  report.fixture.unchanged = baselineFixture.sha256 === finalBaseline.sha256 && candidateFixture.sha256 === finalCandidate.sha256;
  report.semanticDifferenceCount = report.measurements.reduce((sum, entry) => sum + entry.semanticDifferencePairs, 0);
  report.invalidSampleCount = report.measurements.reduce((sum, entry) => sum + entry.invalidSamples.length, 0);
  report.persistentNoiseCount = report.measurements.filter((entry) => entry.persistentNoise).length;
  report.budgetBreaches = report.measurements.flatMap((entry) => {
    const budgets = entry.regressionBudgets;
    return ["durationMs", "peakTreeRssMiB"].filter((metric) => budgets[metric].evaluated && !budgets[metric].withinBudget)
      .map((metric) => ({ workload: entry.workload, projection: entry.projection, mode: entry.mode, metric, ...budgets[metric] }));
  });
  const blockers = [];
  if (!report.fixture.unchanged) blockers.push("fixture changed during measurement");
  if (report.invalidSampleCount) blockers.push(`${report.invalidSampleCount} invalid samples`);
  if (report.persistentNoiseCount) blockers.push(`${report.persistentNoiseCount} workloads remained noisy after repeat`);
  if (report.budgetBreaches.length) blockers.push(`${report.budgetBreaches.length} performance budget breaches`);
  if (sizeComparison.packagePairReviewRequired) blockers.push("analyzer and CLI tarball increase exceeds the review threshold");
  if (sizeComparison.webGzipReviewRequired) blockers.push("production web JS gzip increase exceeds the review threshold");
  const missingInventory = [...inventoryCoverage.missingSelectorWorkloads, ...inventoryCoverage.missingG0Cases,
    ...inventoryCoverage.missingPerformanceWorkloads, ...inventoryCoverage.missingReleaseEvidenceCases];
  const sizeEvidenceComplete = sizeComparison.packagePair.status === "measured" && sizeComparison.webGzip.status === "measured";
  report.inventoryComplete = missingInventory.length === 0 && sizeEvidenceComplete;
  if (options.requireCompleteInventory && !report.inventoryComplete) {
    blockers.push(`required inventory or release size evidence missing: ${missingInventory.join(", ") || "artifact size measurements"}`);
  }
  report.runStatus = blockers.length ? "blocked" : report.semanticDifferenceCount ? "review-required"
    : report.inventoryComplete ? "measured" : "partial";
  report.blockers = blockers;
  report.completedAt = new Date().toISOString();
  writeJson(output, report);
  writeJson(path.join(artifactsDirectory, "run.json"), {
    schema: "monoatlas.analysis-paired-run/v1", startedAt: report.createdAt, completedAt: report.completedAt,
    status: report.runStatus, completedMeasurements: report.measurements.length, totalMeasurements: report.measurements.length,
    commands: selectedCases, report: output,
  });
  process.stdout.write(`Paired analysis: ${report.runStatus}; ${report.measurements.length} workload/mode/projection groups, ` +
    `${report.semanticDifferenceCount} differing sample pairs; report ${output}\n`);
  if (blockers.length) process.exitCode = 1;
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error}\n`);
  process.exitCode = 1;
});
