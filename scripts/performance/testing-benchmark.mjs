import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testingBaselineIdentity, testingBenchmarkRegressions, testingDependencyIdentity } from "./testing-benchmark-identity.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const flag = process.argv[index];
  assert.ok(["--runs", "--output", "--baseline"].includes(flag), `Unknown option: ${flag}`);
  assert.ok(process.argv[index + 1] && !Object.hasOwn(options, flag), `${flag} requires one value`);
  options[flag] = process.argv[index + 1];
}
const runs = Number(options["--runs"] ?? 3);
assert.ok(Number.isInteger(runs) && runs >= 3, "Use at least three runs for cold/warm medians.");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-testing-benchmark-"));
const hash = (filename) => createHash("sha256").update(fs.readFileSync(filename)).digest("hex");
const receipts = [];
const groups = new Map();
const identity = {
  node: process.version, platform: process.platform, arch: process.arch,
  cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length,
  corpus: hash(path.join(root, "scripts/acceptance/testing-session.mjs")),
  fixture: hash(path.join(root, "scripts/acceptance/fixtures/testing-system.mjs")),
  lockfile: hash(path.join(root, "package-lock.json")),
};

async function runSample(index) {
  const receipt = path.join(scratch, `${index}.json`);
  const logfile = path.join(scratch, `${index}.log`);
  const descriptor = fs.openSync(logfile, "w");
  try {
    const child = spawn(process.execPath, [path.join(root, "scripts/acceptance/testing-session.mjs"), "--benchmark"], {
      cwd: root, stdio: ["ignore", descriptor, descriptor],
      env: { ...process.env, MONOATLAS_TESTING_SESSION_RECEIPT: receipt, MONOATLAS_KEEP_TESTING_SESSION_ACCEPTANCE: "1" },
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (status, signal) => signal ? reject(new Error(`Benchmark terminated by ${signal}`)) : resolve(status));
    });
    assert.equal(code, 0, `Benchmark failed. Log: ${logfile}`);
    const report = JSON.parse(fs.readFileSync(receipt, "utf8"));
    const consumer = path.join(report.scratch, "consumer");
    report.externalDependenciesSha256 = testingDependencyIdentity(JSON.parse(fs.readFileSync(path.join(consumer, "package-lock.json"), "utf8")));
    if (process.env.MONOATLAS_KEEP_TESTING_SESSION_ACCEPTANCE !== "1") {
      const evidenceKey = createHash("sha256").update(consumer).digest("hex");
      fs.rmSync(path.join(os.tmpdir(), "monoatlas-test-evidence", evidenceKey), { recursive: true, force: true });
      fs.rmSync(report.scratch, { recursive: true, force: true });
      report.scratch = "removed-on-exit";
    }
    return report;
  } finally {
    fs.closeSync(descriptor);
  }
}

function writeReport(report) {
  const json = `${JSON.stringify(report, null, 2)}\n`;
  if (options["--output"]) {
    fs.mkdirSync(path.dirname(path.resolve(options["--output"])), { recursive: true });
    fs.writeFileSync(options["--output"], json);
  } else process.stdout.write(json);
}

try {
  for (let index = 0; index < runs; index += 1) {
    process.stderr.write(`Testing benchmark ${index + 1}/${runs}; log ${path.join(scratch, `${index}.log`)}\n`);
    const receipt = await runSample(index);
    assert.equal(receipt.status, "passed");
    assert.ok(receipt.consumerLockfileSha256, "The installed dependency lock must be recorded.");
    identity.consumerLockfile ??= receipt.consumerLockfileSha256;
    identity.externalDependencies ??= receipt.externalDependenciesSha256;
    identity.configuration ??= receipt.configurationSha256;
    assert.equal(receipt.configurationSha256, identity.configuration, "Fixture configuration changed between samples.");
    assert.equal(receipt.externalDependenciesSha256, identity.externalDependencies, "External toolchain changed between samples.");
    assert.equal(receipt.consumerLockfileSha256, identity.consumerLockfile, "Installed dependencies changed between samples.");
    receipts.push(receipt);
    for (const measurement of receipt.measurements) {
      if (!measurement.variants && !/^(?:inspect|discover)\b/.test(measurement.operation) &&
          !(/^verify\b/.test(measurement.operation) && measurement.status === "passed")) continue;
      const key = measurement.variants ? `${measurement.operation}:${measurement.variants}:${measurement.mode ?? "separate"}` : measurement.operation;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(measurement.elapsedMs);
    }
  }

  const measurements = Object.fromEntries([...groups].map(([key, samplesMs]) => {
    const sorted = [...samplesMs].sort((left, right) => left - right);
    const midpoint = Math.floor(sorted.length / 2);
    const medianMs = sorted.length % 2 ? sorted[midpoint] : (sorted[midpoint - 1] + sorted[midpoint]) / 2;
    return [key, { samplesMs, medianMs, maximumMs: Math.max(...samplesMs) }];
  }));
  const regressions = [];
  if (options["--baseline"]) {
    const baseline = JSON.parse(fs.readFileSync(options["--baseline"], "utf8"));
    assert.deepEqual(testingBaselineIdentity(baseline.identity), testingBaselineIdentity(identity), "Baseline requires the same corpus, external dependencies, Node and host CPU.");
    regressions.push(...testingBenchmarkRegressions(measurements, baseline.measurements));
  }
  const report = {
    apiVersion: "monoatlas.testing-benchmark/v1", status: regressions.length ? "failed" : "passed",
    identity, measurements, regressions, receipts,
    limitations: ["Synthetic native Node corpus; no Execbook budget claim.",
      "Each repetition installs fresh packed artifacts; API cold/warm denotes evidence-store state, not OS page cache or a new process per operation.",
      "Host applications remain active; three samples do not establish a meaningful p95."],
  };
  writeReport(report);
  fs.rmSync(scratch, { recursive: true, force: true });
  if (regressions.length) process.exitCode = 1;
} catch (error) {
  writeReport({ apiVersion: "monoatlas.testing-benchmark/v1", status: "failed", identity, receipts,
    error: { message: error.message, stack: error.stack }, scratch,
    logs: fs.readdirSync(scratch).filter((file) => file.endsWith(".log")).map((file) => ({
      file, tail: fs.readFileSync(path.join(scratch, file), "utf8").slice(-20_000),
    })) });
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
