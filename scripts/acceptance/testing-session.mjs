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
import { packageArchive } from "./package-archive.mjs";
import { compareInstrumentationOverhead, createTestingCalibrationPlan } from "../performance/testing-calibration.mjs";
import { testingDependencyIdentity } from "../performance/testing-benchmark-identity.mjs";

const npm = resolvePackageManager("npm");
const scratch = fs.mkdtempSync(path.join(assertIsolatedTemporaryRoot(), "monoatlas-testing-session-"));
const consumer = path.join(scratch, "consumer");
const artifacts = path.join(scratch, "artifacts");
const keepScratch = process.env.MONOATLAS_KEEP_TESTING_SESSION_ACCEPTANCE === "1";
const receiptPath = process.env.MONOATLAS_TESTING_SESSION_RECEIPT;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const commands = [];
const measurements = [];
const packed = [];
const started = performance.now();
let successful = false;
let calibrationData = null;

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
      ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? { npm_config_offline: "true" } : {}) } });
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

function processTreeUsage(rootPid) {
  if (process.platform !== "linux") return null;
  const members = new Set();
  let peakRssKiB = 0;
  let swapKiB = 0;
  const visit = (pid) => {
    if (members.has(pid)) return;
    members.add(pid);
    try {
      const status = fs.readFileSync(`/proc/${pid}/status`, "utf8");
      peakRssKiB += Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1] ?? 0);
      swapKiB += Number(status.match(/^VmSwap:\s+(\d+)/m)?.[1] ?? 0);
      const children = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8").trim();
      for (const child of children ? children.split(/\s+/).map(Number) : []) visit(child);
    } catch { /* A process may exit between reading its parent and its status. */ }
  };
  visit(rootPid);
  return { childProcesses: Math.max(0, members.size - 1), peakRssKiB, swapKiB };
}

async function runCalibrated(command, args, cwd, timePath, sample, parseReport = true, extraEnv = {}) {
  const filename = path.join(scratch, `calibration-${sample.sequence}.time`);
  const process = spawn(timePath, ["-f", "%e %U %S %M", "-o", filename, "--", command, ...args], {
    cwd, stdio: ["ignore", "pipe", "pipe"],
    env: { ...globalThis.process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false", ...extraEnv },
  });
  let stdout = "";
  let stderr = "";
  process.stdout.setEncoding("utf8").on("data", (value) => { stdout += value; });
  process.stderr.setEncoding("utf8").on("data", (value) => { stderr += value; });
  let childProcesses = 0;
  let peakRssKiB = 0;
  let swapKiB = 0;
  let treeSamples = 0;
  const sampleTree = () => {
    const observed = processTreeUsage(process.pid);
    if (!observed) return;
    treeSamples += 1;
    childProcesses = Math.max(childProcesses, observed.childProcesses);
    peakRssKiB = Math.max(peakRssKiB, observed.peakRssKiB);
    swapKiB = Math.max(swapKiB, observed.swapKiB);
  };
  const poll = setInterval(sampleTree, 20);
  const status = await new Promise((resolve, reject) => {
    process.once("error", reject);
    process.once("close", resolve);
  }).finally(() => clearInterval(poll));
  sampleTree();
  if (parseReport) assert.ok([0, 1, 2, 3].includes(status), `Calibration process was terminated (${sample.sequence}): ${stderr.slice(-5000)}`);
  else assert.equal(status, 0, `Control command failed (${sample.sequence}): ${command} ${args.join(" ")}\n${stderr.slice(-5000)}`);
  const time = fs.readFileSync(filename, "utf8").trim().match(/^(?:Command exited with non-zero status \d+\n)?(\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (\d+)$/);
  assert.ok(time, `GNU time did not return valid resource observations for sample ${sample.sequence}: ${fs.readFileSync(filename, "utf8")}`);
  const report = parseReport ? JSON.parse(stdout) : null;
  commands.push({ executable: command, args, cwd: path.relative(scratch, cwd), status,
    elapsedMs: Math.round(Number(time[1]) * 1000), outputSha256: sha256(`${stdout}\n${stderr}`) });
  return { report, wallMs: Number(time[1]) * 1000, cpuMs: (Number(time[2]) + Number(time[3])) * 1000,
    peakRssKiB: Number(time[4]), sampledProcessTreePeakRssKiB: treeSamples ? peakRssKiB : null,
    childProcesses: treeSamples ? childProcesses : null, swapKiB: treeSamples ? swapKiB : null };
}

function pack(name) {
  fs.mkdirSync(artifacts, { recursive: true });
  const { filename } = packageArchive(name, artifacts);
  packed.push({ name, sha256: sha256(fs.readFileSync(filename)), bytes: fs.statSync(filename).size });
  return filename;
}

function testingCommand(args, format, accepted) {
  const cliPath = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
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
  assert.equal(report.apiVersion, "monoatlas.test-gate/v1", label);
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

function calibrationOutcome(report) {
  const runs = report.runs ?? (report.results ?? []).flatMap((entry) => entry.runs ?? []);
  return {
    status: report.status,
    cases: runs.flatMap((run) => (run.cases ?? run.discovery?.cases ?? []).map((entry) => ({ ...entry, variant: entry.variant ?? run.scope?.variantId ?? null }))),
    attempts: runs.flatMap((run) => (run.attempts ?? []).map((entry) => ({ ...entry, variant: entry.variant ?? run.scope?.variantId ?? null }))),
    files: runs.flatMap((run) => run.selectedFiles ?? run.discovery?.selectedFiles ?? []).sort(),
    errors: runs.flatMap((run) => run.errors ?? []),
    coverage: (report.coverage ?? []).flatMap((entry) => entry.files ?? entry.coverage?.files ?? entry.data?.files ?? []),
  };
}

async function consumerCalibration({ consumer, config, system, gate }) {
  const calibrationOptions = JSON.parse(process.env.MONOATLAS_TESTING_CALIBRATION_OPTIONS ?? "{}");
  const plan = createTestingCalibrationPlan(calibrationOptions);
  const timePath = process.platform === "linux" && fs.existsSync("/usr/bin/time") ? "/usr/bin/time" : null;
  assert.ok(timePath, "Consumer calibration requires Linux GNU /usr/bin/time for CPU and RSS observations.");
  for (const name of ["alpha-a", "alpha-b", "alpha-c", "beta-a"]) fs.rmSync(path.join(consumer, `tests/scripts/${name}.unit.test.mjs`), { force: true });
  write("scripts/calibration.js", "export function classify(value) { return value > 0 ? 'positive' : 'non-positive'; }\n");
  write("vitest.calibration.config.mjs", `import { defineConfig } from "vitest/config";\nexport default defineConfig({ cacheDir: ".calibration-cache/vite", test: { include: ["tests/scripts/calibration-*.unit.test.mjs"], pool: "forks", isolate: true, fileParallelism: true, maxWorkers: 8, sequence: { concurrent: false }, coverage: { provider: "v8", include: ["scripts/calibration.js"], reporter: ["json"] } } });\n`);
  for (let file = 0; file < 8; file += 1) {
    const body = [`import { describe, expect, it } from "vitest";`,
      `import { classify } from "../../scripts/calibration.js";`,
      `describe("calibration worker file ${file}", () => {`];
    for (let test = 0; test < 8; test += 1) {
      const value = test % 2 ? -1 : 1;
      body.push(`  it("case ${file}-${test}", async () => { await new Promise((resolve) => setTimeout(resolve, 5)); expect(classify(${value})).toBe(${JSON.stringify(value > 0 ? "positive" : "non-positive")}); });`);
    }
    body.push("});", "");
    write(`tests/scripts/calibration-${file}.unit.test.mjs`, body.join("\n"));
  }

  const suite = {
    id: "calibration", owner: "repository", kind: "unit", runner: "vitest", runnerVersion: "5.1.2", bridgeVersion: null, command: null,
    cwd: ".", config: "vitest.calibration.config.mjs", files: { include: ["tests/scripts/calibration-*.unit.test.mjs"], exclude: [] },
    timeoutMs: 120_000, environment: "node", participants: [], retryPolicy: { retries: 0 },
    requiredCapabilities: ["discovery", "results", "coverage"], prerequisites: [],
    variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }],
    coverage: { mode: "report", metrics: ["lines", "branches", "functions", "statements"], thresholds: {}, include: ["scripts/calibration.js"], exclude: [] },
  };
  system.apiVersion = "monoatlas.testing-system/v3";
  system.vitestPolicy = { scope: "all-managed-vitest",
    execution: { pool: "forks", isolate: true, fileParallelism: true, sequenceConcurrent: false },
    nestedAnalysis: { matlasCheckMaxWorkers: 1 } };
  suite.executionPolicy = { environmentProof: "project", maxWorkers: 1, maxConcurrency: 1, budget: null };
  system.owners = system.owners.filter(({ owner }) => owner === "repository");
  system.suites = [suite];
  system.gates = [{ ...gate, id: "calibration", requiredSuites: [{ suite: suite.id, variants: ["node"] }] }];
  system.requirements = [];
  writeJson(".monoatlas/config.yaml", config);

  const cliPath = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const vitestPath = path.join(consumer, "node_modules/vitest/vitest.mjs");
  const reporterPath = path.join(consumer, "node_modules/@monoatlas/analyzer/dist/features/testing/infrastructure/runner/vitest-attempt-reporter.js");
  assert.ok(fs.existsSync(reporterPath), "The installed analyzer Vitest reporter is required for paired overhead measurement.");
  const samples = [];
  const pairedReporter = [];
  const controlRepetitions = 5;
  for (const sample of plan) {
    suite.executionPolicy = { environmentProof: "project", maxWorkers: sample.workerCount,
      maxConcurrency: sample.workerCount, budget: null };
    suite.coverage = sample.coverage
      ? { mode: "report", metrics: ["lines", "branches", "functions", "statements"], thresholds: {}, include: ["scripts/calibration.js"], exclude: [] }
      : { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] };
    suite.requiredCapabilities = sample.coverage ? ["discovery", "results", "coverage"] : ["discovery", "results"];
    writeJson(".monoatlas/config.yaml", config);
    const cacheRoot = path.join(consumer, ".calibration-cache");
    if (sample.cache === "cold") fs.rmSync(cacheRoot, { recursive: true, force: true });
    else fs.mkdirSync(cacheRoot, { recursive: true });
    const cliResult = await runCalibrated(process.execPath,
      [cliPath, "tests", "run", "--gate", "calibration", "--force", "--format", "json", "--full"],
      consumer, timePath, sample);
    assert.equal(cliResult.report.status, "passed", `MonoAtlas run failed (${sample.sequence}): ${JSON.stringify({
      status: cliResult.report.status, apiVersion: cliResult.report.apiVersion, ok: cliResult.report.ok,
      exitCode: cliResult.report.exitCode, errors: cliResult.report.errors, reasons: cliResult.report.reasons,
      static: { status: cliResult.report.static?.status, diagnostics: cliResult.report.static?.diagnostics?.slice(0, 10),
        summary: cliResult.report.static?.summary, errors: cliResult.report.static?.errors },
      nestedReport: { status: cliResult.report.report?.status, exitCode: cliResult.report.report?.exitCode,
        errors: cliResult.report.report?.errors, reasons: cliResult.report.report?.reasons },
      findings: cliResult.report.findings?.filter(({ passed, status }) => passed === false || status === "violation"),
      suites: cliResult.report.suites?.map(({ suiteId, status, reasons, runs, capabilities }) => ({ suiteId, status, reasons, capabilities, runs })),
      results: cliResult.report.results?.map(({ suiteId, status, reasons, runs }) => ({ suiteId, status, reasons,
        runs: runs?.map(({ status, capabilities, coverage, errors }) => ({ status, capabilities, coverage, errors })) })),
      operation: cliResult.report.operation, command: cliResult.report.command,
    })}`);
    const outcome = calibrationOutcome(cliResult.report);
    assert.equal(outcome.cases.length, 64, `Every calibration case must be reported: ${JSON.stringify({ keys: Object.keys(cliResult.report),
      results: cliResult.report.results?.map((result) => ({ keys: Object.keys(result), runs: result.runs?.map((entry) => ({ keys: Object.keys(entry), cases: entry.cases?.length, attempts: entry.attempts?.length, discovery: entry.discovery })) })) })}`);
    assert.equal(outcome.attempts.length, 64, "Every calibration case must have an attempt.");
    samples.push({ ...sample, wallMs: cliResult.wallMs, cpuMs: cliResult.cpuMs,
      peakRssKiB: cliResult.sampledProcessTreePeakRssKiB ?? cliResult.peakRssKiB,
      rawPeakRssKiB: cliResult.peakRssKiB, childProcesses: cliResult.childProcesses, swapKiB: cliResult.swapKiB,
      retries: outcome.attempts.reduce((sum, attempt) => sum + Math.max(0, (attempt.attempt ?? 1) - 1), 0), outcome });
    if (sample.repetition > controlRepetitions) continue;

    const directSample = { ...sample, sequence: `${sample.sequence}-direct` };
    const directReport = path.join(scratch, `calibration-direct-${sample.sequence}.json`);
    const directArgs = [vitestPath, "run", "--config", "vitest.calibration.config.mjs", `--maxWorkers=${sample.workerCount}`,
      "--reporter=json", "--outputFile", directReport,
      ...(sample.coverage ? ["--coverage"] : [])];
    if (sample.cache === "cold") fs.rmSync(cacheRoot, { recursive: true, force: true });
    const direct = await runCalibrated(process.execPath, directArgs, consumer, timePath, directSample, false);
    const reporterAttempts = path.join(scratch, `calibration-reporter-${sample.sequence}.jsonl`);
    fs.rmSync(reporterAttempts, { force: true });
    if (sample.cache === "cold") fs.rmSync(cacheRoot, { recursive: true, force: true });
    const directWithReporter = await runCalibrated(process.execPath, [vitestPath, "run", "--config", "vitest.calibration.config.mjs",
      `--maxWorkers=${sample.workerCount}`, "--reporter=json", "--outputFile", path.join(scratch, `calibration-reporter-${sample.sequence}.json`),
      `--reporter=${reporterPath}`, ...(sample.coverage ? ["--coverage"] : [])], consumer, timePath,
    { ...directSample, sequence: `${sample.sequence}-reporter` }, false, { MONOATLAS_VITEST_ATTEMPT_REPORT: reporterAttempts });
    const attempts = fs.readFileSync(reporterAttempts, "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
    const directReportData = JSON.parse(fs.readFileSync(directReport, "utf8"));
    const directCases = (directReportData.testResults ?? []).flatMap((file) => (file.assertionResults ?? []).map((entry) => ({
      file: path.relative(consumer, file.name).split(path.sep).join("/"),
      fullName: (entry.fullName ?? entry.title).replace(/\s*>\s*/g, " "), status: entry.status, retryCount: entry.retry ?? 0,
    }))).sort((left, right) => left.file.localeCompare(right.file) || left.fullName.localeCompare(right.fullName));
    const reporterCases = attempts.map((entry) => ({ file: path.relative(consumer, entry.moduleId).split(path.sep).join("/"),
      fullName: entry.fullName.replace(/\s*>\s*/g, " "), status: entry.result?.state, retryCount: entry.diagnostic?.retryCount ?? 0 }))
      .sort((left, right) => left.file.localeCompare(right.file) || left.fullName.localeCompare(right.fullName));
    assert.equal(attempts.length, 64, "The installed reporter must record every calibration case.");
    assert.deepEqual(reporterCases, directCases, "Reporter and control runs must preserve case names, statuses, and retries.");
    pairedReporter.push({ workerCount: sample.workerCount, cache: sample.cache, coverage: sample.coverage,
      withoutReporterMs: direct.wallMs, withReporterMs: directWithReporter.wallMs,
      overheadMs: directWithReporter.wallMs - direct.wallMs,
      overheadPercent: ((directWithReporter.wallMs - direct.wallMs) / direct.wallMs) * 100,
      reporterCases: attempts.length, reporterStatuses: { passed: attempts.filter(({ result }) => result?.state === "passed").length } });
    Object.assign(samples.at(-1), { directVitestWallMs: direct.wallMs, directVitestWithReporterWallMs: directWithReporter.wallMs,
      directReporterOverheadMs: directWithReporter.wallMs - direct.wallMs,
      directReporterOverheadPercent: ((directWithReporter.wallMs - direct.wallMs) / direct.wallMs) * 100 });
  }

  const inspectionSamples = { "v2-null": [], "v2-active": [], "v3-active": [] };
  const v3Policy = structuredClone(system.vitestPolicy);
  const v3ExecutionPolicy = structuredClone(suite.executionPolicy);
  const v3ApiVersion = system.apiVersion;
  const profileOrder = ["v2-null", "v2-active", "v3-active"];
  for (let index = 1; index <= controlRepetitions; index += 1) {
    const offset = (index - 1) % profileOrder.length;
    const orderedProfiles = [...profileOrder.slice(offset), ...profileOrder.slice(0, offset)];
    for (const profile of orderedProfiles) {
      if (profile === "v2-null") {
        system.apiVersion = "monoatlas.testing-system/v2";
        system.vitestPolicy = null;
        delete suite.executionPolicy;
      } else if (profile === "v2-active") {
        system.apiVersion = "monoatlas.testing-system/v2";
        system.vitestPolicy = structuredClone(v3Policy);
        delete suite.executionPolicy;
      } else {
        system.apiVersion = v3ApiVersion;
        system.vitestPolicy = structuredClone(v3Policy);
        suite.executionPolicy = structuredClone(v3ExecutionPolicy);
      }
      suite.requiredCapabilities = ["discovery", "results"];
      suite.coverage = { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] };
      writeJson(".monoatlas/config.yaml", config);
      const measured = await runCalibrated(process.execPath, [cliPath, "tests", "inspect", "--format", "json", "--full"],
        consumer, timePath, { sequence: `inspect-${profile}-${index}` });
      // Each profile rewrite invalidates previous execution evidence. Only the static phases are measured here.
      assert.equal(measured.report.static?.status, "observed", `${profile} static analysis was incomplete.`);
      assert.ok(["observed", "stale", "insufficient"].includes(measured.report.status),
        `${profile} inspection failed (${measured.report.status}).`);
      assert.equal(measured.report.exitCode, measured.report.status === "observed" ? 0 : 3);
      const phases = measured.report.performance?.phases ?? [];
      assert.ok(phases.length, `${profile} inspection must expose static analysis performance phases.`);
      const staticPhases = phases.filter(({ suiteId }) => suiteId === undefined || suiteId === null)
        .map(({ phase, name, durationMs }) => ({ phase: phase ?? name ?? "unknown", durationMs }))
        .filter(({ durationMs }) => Number.isFinite(durationMs));
      const analysisPhases = staticPhases.filter(({ phase }) => ["workspace-inventory", "projects", "graph", "native-quality", "vitest-eslint"].includes(phase));
      assert.ok(analysisPhases.length, `${profile} inspection did not expose recognized analysis-phase timings: ${staticPhases.map(({ phase }) => phase).join(", ")}`);
      inspectionSamples[profile].push({ status: measured.report.status, wallMs: measured.wallMs,
        staticPhaseMs: staticPhases.reduce((sum, entry) => sum + entry.durationMs, 0),
        analysisPhaseMs: analysisPhases.reduce((sum, entry) => sum + entry.durationMs, 0),
        phases: staticPhases });
    }
  }
  const medianOf = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  const summarizeInspect = (entries) => {
    const phaseNames = [...new Set(entries.flatMap(({ phases }) => phases.map(({ phase }) => phase)))].sort();
    return {
      wallMedianMs: medianOf(entries.map(({ wallMs }) => wallMs)),
      staticPhaseMedianMs: medianOf(entries.map(({ staticPhaseMs }) => staticPhaseMs)),
      analysisPhaseMedianMs: medianOf(entries.map(({ analysisPhaseMs }) => analysisPhaseMs)),
      phaseMedianMs: Object.fromEntries(phaseNames.map((phase) => [phase,
        medianOf(entries.map(({ phases }) => phases.find((entry) => entry.phase === phase)?.durationMs ?? 0))])),
      samples: entries,
    };
  };
  const reporterOverheadMs = medianOf(pairedReporter.map(({ overheadMs }) => overheadMs));
  const reporterOverheadPercent = medianOf(pairedReporter.map(({ overheadPercent }) => overheadPercent));
  const inspectionSummaries = Object.fromEntries(Object.entries(inspectionSamples).map(([profile, entries]) => [profile, summarizeInspect(entries)]));
  const v2Null = inspectionSummaries["v2-null"];
  const v2Active = inspectionSummaries["v2-active"];
  const v3Active = inspectionSummaries["v3-active"];
  const v2RuleOverhead = compareInstrumentationOverhead(v2Active.analysisPhaseMedianMs, v2Null.analysisPhaseMedianMs);
  const v3IncrementalOverhead = compareInstrumentationOverhead(v3Active.analysisPhaseMedianMs, v2Active.analysisPhaseMedianMs);
  const reporter = { comparison: "same Vitest fixture, worker count, cache condition, and coverage mode; MonoAtlas VitestAttemptReporter toggled",
    controlRepetitionsPerMatrixCell: controlRepetitions, totalControlPairs: pairedReporter.length,
    withoutReporterMedianMs: medianOf(pairedReporter.map(({ withoutReporterMs }) => withoutReporterMs)),
    withReporterMedianMs: medianOf(pairedReporter.map(({ withReporterMs }) => withReporterMs)),
    overheadMs: reporterOverheadMs, overheadPercent: reporterOverheadPercent, investigate: reporterOverheadPercent > 5,
    samples: pairedReporter };
  return { samples, instrumentation: { staticAnalysis: {
      comparison: "Paired tests inspect runs measure only instrumented static phases; v2-null vs v2-active isolates the existing Vitest profile; v2-active vs v3-active isolates v3 executionPolicy support.",
      controlRepetitions, profiles: inspectionSummaries,
      v2ProfileOverhead: { overheadMs: v2RuleOverhead.overheadMs, overheadPercent: v2RuleOverhead.overheadPercent,
        investigate: v2RuleOverhead.investigate, control: "v2-null", current: "v2-active" },
      v3IncrementalOverhead: { overheadMs: v3IncrementalOverhead.overheadMs, overheadPercent: v3IncrementalOverhead.overheadPercent,
        investigate: v3IncrementalOverhead.investigate, control: "v2-active", current: "v3-active" },
    },
    reporter, overhead: { reporterOverheadMs, reporterOverheadPercent,
      v2ProfileOverheadMs: v2RuleOverhead.overheadMs, v2ProfileOverheadPercent: v2RuleOverhead.overheadPercent,
      v3IncrementalOverheadMs: v3IncrementalOverhead.overheadMs, v3IncrementalOverheadPercent: v3IncrementalOverhead.overheadPercent },
    investigateOverFivePercent: reporter.investigate || v2RuleOverhead.investigate || v3IncrementalOverhead.investigate }, plan };
}

async function main() {
  fs.mkdirSync(consumer, { recursive: true });
  const calibrationOnly = process.argv.includes("--calibration-only");
  writeJson("package.json", { name: "monoatlas-testing-session-consumer", version: "1.0.0", private: true, type: "module",
    ...(calibrationOnly ? { devDependencies: { vitest: "5.1.2", "@vitest/coverage-v8": "5.1.2" } } : {}) });
  const analyzerArchive = pack("analyzer");
  const cliArchive = pack("cli");
  run(npm.executable, [...npm.args, "install", "--no-audit", "--no-fund", analyzerArchive, cliArchive]);
  const require = createRequire(path.join(consumer, "package.json"));
  assert.ok(require.resolve("@monoatlas/analyzer/testing").startsWith(path.join(consumer, "node_modules")));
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
  for (const name of ["alpha-a", "alpha-b", "alpha-c", "beta-a"]) {
    write(`tests/scripts/${name}.unit.test.mjs`, sources["tests/scripts/identity.unit.test.mjs"]
      .replace("reports the repository test runner", `${name} reports the repository test runner`));
  }
  writeJson(".monoatlas/config.yaml", config);
  run("git", ["init", "-q"]);
  run("git", ["add", ".monoatlas/config.yaml", "scripts/identity.js", "tests/scripts"]);

  if (calibrationOnly) {
    calibrationData = await consumerCalibration({ consumer, config, system, gate });
    successful = true;
    return;
  }

  const limited = structuredClone(config);
  limited.testingSystem.apiVersion = "monoatlas.testing-system/v3";
  limited.testingSystem.vitestPolicy = null;
  for (const suite of limited.testingSystem.suites) {
    suite.executionPolicy = { environmentProof: "none", maxWorkers: 1, maxConcurrency: null,
      budget: { reserveCpu: 0, reserveMiB: 1024, workerMiB: 1_000_000_000 } };
  }
  writeJson(".monoatlas/config.yaml", limited);
  const refused = cli(["run", "--gate", gate.id], [2]);
  assert.ok(refused.results.length > 0);
  for (const result of refused.results) {
    const reasons = result.suites[0].reasons;
    assert.match(reasons[0], /preflight:TEST_BUDGET_OVER_BUDGET.*MiB.*1000001024 MiB/);
    assert.ok(!reasons.includes("runner-version-mismatch"));
    assert.ok(result.runs.every((run) => run.attempts.length === 0));
  }
  writeJson(".monoatlas/config.yaml", config);

  const cache = "tests/scripts/__pycache__";
  write(`${cache}/identity.cpython-324.pyc`, "compiled Python payload\n");
  const inspection = cli(["inspect"]);
  assert.equal(inspection.static.capabilitiesBySuite.alpha.inventory.status, "observed");
  assert.equal(inspection.static.capabilitiesBySuite.alpha.inventory.reasons, undefined);
  const inspectionText = testingCommand(["inspect"], "text", [0]).stdout;
  assert.match(inspectionText, /^MonoAtlas tests inspect: observed/m);
  assert.match(inspectionText, /^Scope: repository/m);
  assert.match(inspectionText, /^Inventory: \d+ files, 4 executable tests, 2 suites/m);
  assert.match(inspectionText, /^Test execution: not-run/m);
  assert.doesNotMatch(inspectionText, /^\s*\{"apiVersion"/m);
  const discovered = cli(["discover", "--suite", "alpha", "--variant", "first"], [0, 3]);
  assert.deepEqual(discovered.selectedFiles, ["tests/scripts/alpha-a.unit.test.mjs", "tests/scripts/alpha-b.unit.test.mjs", "tests/scripts/alpha-c.unit.test.mjs"]);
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
  run("git", ["rm", "--cached", "--", "tests/scripts/alpha-c.unit.test.mjs"]);
  write(".gitignore", "tests/scripts/alpha-c.unit.test.mjs\n");
  run("git", ["add", ".gitignore"]);
  const stale = cli(["verify", "--gate", gate.id], [1, 2, 3]);
  assert.equal(stale.passed, false, "Git ignore and tracked membership changes stale prior gate evidence");
  assert.notEqual(stale.status, "passed", "changed repository selection cannot retain a passing gate");
  const refreshed = cli(["run", "--gate", gate.id]);
  passed(refreshed, "gate after Git ignore and tracked membership change");
  session(refreshed, false);
  assert.ok(runIds(refreshed).every((id) => !runIds(first).includes(id)), "repository selection change creates new run identities");
  passed(cli(["verify", "--gate", gate.id]), "verification after repository selection refresh");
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
  writeJson(".monoatlas/config.yaml", config);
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
  writeJson(".monoatlas/config.yaml", config);
  assert.equal(cli(["inspect"]).static.capabilitiesBySuite.alpha.inventory.status, "observed");
  passed(cli(["run", "--gate", gate.id]), "gate with explicitly excluded cache payload");
  alpha.files = originalFiles;
  writeJson(".monoatlas/config.yaml", config);
  fs.rmSync(path.join(consumer, cache), { recursive: true });

  const missingAssertion = "tests/scripts/alpha-a.unit.test.mjs";
  const originalTest = fs.readFileSync(path.join(consumer, missingAssertion), "utf8");
  write(missingAssertion, 'import test from "node:test";\ntest("has no assertions", () => {});\n');
  const violations = cli(["inspect"], [1]);
  assert.ok(violations.static.diagnostics.some(({ ruleId, location }) => ruleId === "VITEST-001" && location.file === missingAssertion));
  const violationText = testingCommand(["inspect"], "text", [1]).stdout;
  assert.match(violationText, /^MonoAtlas tests inspect: failed/m);
  assert.match(violationText, /^ERROR VITEST-001\ntests\/scripts\/alpha-a\.unit\.test\.mjs/m);
  assert.doesNotMatch(violationText, /^\s*\{"apiVersion"/m);
  write(missingAssertion, originalTest);
  writeJson(".monoatlas/config.yaml", {});
  assert.equal(cli(["inspect"], [2]).status, "configuration-error");
  const configurationText = testingCommand(["inspect"], "text", [2]).stdout;
  assert.match(configurationText, /^MonoAtlas tests inspect: configuration-error/m);
  assert.match(configurationText, /^ERROR .*\.monoatlas\/config\.yaml/m);
  writeJson(".monoatlas/config.yaml", config);

  // Simulate build products changing under a declared source root during the test itself.
  const betaPath = "tests/scripts/beta-a.unit.test.mjs";
  const betaSource = fs.readFileSync(path.join(consumer, betaPath), "utf8");
  write("scripts/Example.csproj", "<Project />");
  write("scripts/.gitignore", "bin/\nobj/\n");
  write("scripts/obj/project.assets.json", "{}");
  write(betaPath, betaSource + `
    import { writeFileSync, mkdirSync } from "node:fs";
    mkdirSync("scripts/bin", { recursive: true });
    writeFileSync("scripts/bin/Example.dll", "output");
    writeFileSync("scripts/obj/project.assets.json", '{"changed":true}');
  `);
  const built = cli(["run", "--suite", "beta", "--variant", "node"]);
  passed(built, "ignored build outputs during execution");
  assert.equal(built.runs[0].inputsUnchanged, true);
  assert.equal(built.runs[0].runnerInputChanges, undefined);
  write(betaPath, betaSource);
  for (const file of ["Example.csproj", ".gitignore", "bin/Example.dll", "obj/project.assets.json"]) {
    fs.rmSync(path.join(consumer, "scripts", file));
  }

  if (process.argv.includes("--benchmark")) {
    const testing = await import(pathToFileURL(require.resolve("@monoatlas/analyzer/testing")).href);
    for (const count of [1, 10, 50]) {
      system.suites = [{ ...structuredClone(base), id: "batch", files: { include: ["tests/scripts/*.unit.test.mjs"], exclude: [] },
        variants: Array.from({ length: count }, (_, index) => variant(`variant-${index + 1}`)) }];
      system.gates = [{ ...gate, requiredSuites: [{ suite: "batch", variants: system.suites[0].variants.map(({ id }) => id) }] }];
      writeJson(".monoatlas/config.yaml", config);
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
    writeJson(".monoatlas/config.yaml", config);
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
  assert.match(mutationText, /^MonoAtlas tests run: stale/m);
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
    const child = spawn(process.execPath, [path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js"),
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
  const lockfile = fs.existsSync(path.join(consumer, "package-lock.json"))
    ? JSON.parse(fs.readFileSync(path.join(consumer, "package-lock.json"), "utf8")) : null;
  const receipt = { apiVersion: "monoatlas.testing-session-acceptance/v1", status: successful ? "passed" : "failed",
    elapsedMs: Math.round(performance.now() - started), environment: { node: process.version, platform: process.platform, arch: process.arch,
      os: os.release(), maxRssKiB: process.resourceUsage().maxRSS },
    consumerLockfileSha256: fs.existsSync(path.join(consumer, "package-lock.json")) ? sha256(fs.readFileSync(path.join(consumer, "package-lock.json"))) : null,
    externalDependenciesSha256: lockfile ? testingDependencyIdentity(lockfile) : null,
    configurationSha256: fs.existsSync(path.join(consumer, ".monoatlas/config.yaml")) ? sha256(fs.readFileSync(path.join(consumer, ".monoatlas/config.yaml"))) : null,
    packages: packed, commands, measurements,
    calibrationSamples: calibrationData?.samples ?? [],
    instrumentation: calibrationData?.instrumentation ?? null,
    limitations: ["Native Node runner only; timings describe this host and include real subprocess execution.",
      "Batch benchmarks call the installed public API in one process; cold and warm refer to the evidence store.",
      "maxRssKiB measures the harness process, not aggregate child-process memory."], scratch: keepScratch ? scratch : "removed-on-exit" };
  if (receiptPath) {
    fs.mkdirSync(path.dirname(path.resolve(receiptPath)), { recursive: true });
    fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  }
  if (keepScratch) console.log(`Testing session scratch: ${scratch}`);
  else {
    fs.rmSync(path.join(os.tmpdir(), "monoatlas-test-evidence", sha256(consumer)), { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
