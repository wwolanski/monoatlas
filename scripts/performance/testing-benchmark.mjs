import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertTestingCalibrationEquivalent,
  createTestingCalibrationPlan,
  recommendTestingWorkers,
  summarizeCalibrationSamples,
} from "./testing-calibration.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const options = { workers: [1, 2, 4, 6, 8], samples: 5, seed: 0x4d41544c };
const seenOptions = new Set();
for (let index = 2; index < process.argv.length; index += 1) {
  const flag = process.argv[index];
  assert.ok(["--workers", "--samples", "--seed", "--output"].includes(flag), `Unknown option: ${flag}`);
  assert.ok(process.argv[index + 1] && !seenOptions.has(flag), `${flag} requires one value and can only be used once`);
  seenOptions.add(flag);
  const value = process.argv[index + 1];
  if (flag === "--workers") options.workers = value.split(",").map(Number);
  else if (flag === "--samples") options.samples = Number(value);
  else if (flag === "--seed") options.seed = Number(value);
  else options.output = value;
  index += 1;
}
const plan = createTestingCalibrationPlan({ workers: options.workers, repetitions: options.samples, seed: options.seed });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-calibration-"));
const receiptPath = path.join(scratch, "receipt.json");
const logfile = path.join(scratch, "session.log");
const hash = (filename) => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
const identity = {
  node: process.version, platform: process.platform, arch: process.arch,
  cpu: os.cpus()[0]?.model ?? null, logicalCpus: os.cpus().length,
  corpus: hash(path.join(root, "scripts/acceptance/testing-session.mjs")),
  fixture: hash(path.join(root, "scripts/acceptance/fixtures/testing-system.mjs")),
  calibration: hash(path.join(root, "scripts/performance/testing-calibration.mjs")),
  lockfile: hash(path.join(root, "package-lock.json")),
  candidate: process.env.MONOATLAS_CANDIDATE_DIR ? path.resolve(process.env.MONOATLAS_CANDIDATE_DIR) : null,
};

function writeReport(report) {
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (options.output) {
    fs.mkdirSync(path.dirname(path.resolve(options.output)), { recursive: true });
    fs.writeFileSync(options.output, json);
  } else process.stdout.write(json);
}

async function runSession() {
  const descriptor = fs.openSync(logfile, "w");
  try {
    const child = spawn(process.execPath, [path.join(root, "scripts/acceptance/testing-session.mjs"), "--calibration-only"], {
      cwd: root, stdio: ["ignore", descriptor, descriptor],
      env: { ...process.env, MONOATLAS_TESTING_SESSION_RECEIPT: receiptPath,
        MONOATLAS_TESTING_CALIBRATION_OPTIONS: JSON.stringify(options),
        MONOATLAS_KEEP_TESTING_SESSION_ACCEPTANCE: "0" },
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (status, signal) => signal ? reject(new Error(`Calibration terminated by ${signal}`)) : resolve(status));
    });
    assert.equal(code, 0, `Installed-consumer calibration failed. Log: ${logfile}`);
    return JSON.parse(fs.readFileSync(receiptPath, "utf8"));
  } finally {
    fs.closeSync(descriptor);
  }
}

try {
  process.stderr.write(`Calibration: ${plan.length} samples across workers ${options.workers.join(", ")}\n`);
  const receipt = await runSession();
  assert.equal(receipt.status, "passed", "Installed consumer must pass calibration correctness checks.");
  assert.ok(receipt.consumerLockfileSha256, "The installed-consumer lock must be recorded.");
  assert.ok(Array.isArray(receipt.calibrationSamples), "The acceptance session did not return calibration samples.");
  assert.equal(receipt.calibrationSamples.length, plan.length, "The full worker/cache/coverage matrix must complete.");
  for (const [index, sample] of receipt.calibrationSamples.entries()) {
    assert.deepEqual({ workerCount: sample.workerCount, cache: sample.cache, coverage: sample.coverage,
      repetition: sample.repetition, sequence: sample.sequence }, plan[index], `Calibration sample ${index + 1} is out of deterministic order.`);
  }

  for (const coverage of [false, true]) {
    for (const cache of ["cold", "warm"]) {
      const selected = receipt.calibrationSamples.filter((sample) => sample.coverage === coverage && sample.cache === cache);
      assertTestingCalibrationEquivalent(selected.map(({ outcome }) => outcome), { includeCoverage: coverage });
    }
  }
  const allWithoutCoverage = receipt.calibrationSamples.filter((sample) => !sample.coverage).map(({ outcome }) => outcome);
  const allWithCoverage = receipt.calibrationSamples.filter((sample) => sample.coverage).map(({ outcome }) => outcome);
  assertTestingCalibrationEquivalent(allWithoutCoverage, { includeCoverage: false });
  assertTestingCalibrationEquivalent(allWithCoverage, { includeCoverage: true });

  const measurements = summarizeCalibrationSamples(receipt.calibrationSamples);
  const staticAnalysis = receipt.instrumentation?.staticAnalysis ?? null;
  const reporter = receipt.instrumentation?.reporter ?? null;
  const recommendations = Object.fromEntries(["cold", "warm"].flatMap((cache) => [false, true].map((coverage) => [
    `${cache}:${coverage ? "coverage" : "plain"}`, recommendTestingWorkers(measurements, { cache, coverage }),
  ])));
  const completeWorkerMatrix = [1, 2, 4, 6, 8].every((worker) => options.workers.includes(worker));
  const regressions = [];
  const report = {
    apiVersion: "monoatlas.testing-consumer-calibration/v1",
    status: "passed",
    identity: { ...identity, consumerLockfile: receipt.consumerLockfileSha256,
      externalDependencies: receipt.externalDependenciesSha256 ?? null,
      configuration: receipt.configurationSha256 ?? null },
    matrix: { workers: options.workers, repetitions: options.samples, caches: ["cold", "warm"], coverage: [false, true],
      sampleCount: receipt.calibrationSamples.length, seed: options.seed },
    measurements,
    instrumentation: {
      staticAnalysis,
      reporter,
      overhead: receipt.instrumentation?.overhead ?? null,
      investigateOverFivePercent: receipt.instrumentation?.investigateOverFivePercent ??
        [staticAnalysis, reporter].some((entry) => entry?.overheadPercent > 5),
      interpretation: "Static extension cost uses instrumented analysis phases for v2-null, v2-active, and v3-active inspect runs. Reporter cost is the paired difference from toggling the installed MonoAtlas VitestAttemptReporter while retaining Vitest JSON output.",
    },
    recommendations,
    workerRecommendationStatus: completeWorkerMatrix ? "complete-required-worker-matrix" : "provisional-worker-subset",
    correctness: { status: "passed", compared: ["case IDs", "statuses", "variants", "attempts", "selected files", "coverage locations"] },
    resources: { cpu: "per-command user+system time from the acceptance receipt", memory: "sampled peak process-tree RSS",
      children: "maximum observed child-process count", swap: "maximum observed process-tree swap usage", retries: "runner retry count" },
    regressions,
    samples: receipt.calibrationSamples,
    packages: receipt.packages ?? [],
    limitations: [
      "Cold and warm distinguish the consumer's persisted transform/evidence cache states; the operating-system page cache is not flushed.",
      "Recommendations are local to this corpus and host and use the smallest worker count within 5% of the fastest passing median.",
      "A calibration pass establishes result equivalence only for the included reference workload and installed artifact pair.",
    ],
  };
  writeReport(report);
  fs.rmSync(scratch, { recursive: true, force: true });
} catch (error) {
  writeReport({ apiVersion: "monoatlas.testing-consumer-calibration/v1", status: "failed", identity,
    error: { message: error.message, stack: error.stack }, scratch,
    log: fs.existsSync(logfile) ? fs.readFileSync(logfile, "utf8").slice(-20_000) : null });
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
