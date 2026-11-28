import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpus, platform, release, tmpdir, type } from "node:os";
import path from "node:path";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { hrtime } from "node:process";

const GNU_TIME = "/usr/bin/time";
const PROCESS_TIMEOUT_MS = 240_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const EXCLUDED_DIRECTORIES = new Set([
  ".git", "node_modules", ".repoatlas", "dist", "build", "out", "coverage", ".next", ".turbo",
  "test-results", "playwright-report",
]);
const SOURCE_EXTENSIONS = new Set([
  ".cjs", ".css", ".html", ".js", ".jsx", ".mjs", ".scss", ".ts", ".tsx", ".vue",
]);

function repositoryScope(root) {
  let files = 0;
  let sourceFiles = 0;
  let bytes = 0;

  function visit(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!EXCLUDED_DIRECTORIES.has(entry.name)) visit(path.join(directory, entry.name));
        continue;
      }
      if (!entry.isFile() || /\.plan\.(?:json|ya?ml|md)$/i.test(entry.name)) continue;
      const filename = path.join(directory, entry.name);
      const size = statSync(filename).size;
      files += 1;
      bytes += size;
      if (SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) sourceFiles += 1;
    }
  }

  visit(root);
  return {
    files,
    sourceFiles,
    bytes,
    sourceExtensions: [...SOURCE_EXTENSIONS].sort(),
    excludedDirectories: [...EXCLUDED_DIRECTORIES].sort(),
    excludedGeneratedPlanFiles: "Files ending in .plan.json, .plan.yaml, .plan.yml, or .plan.md are excluded.",
    symlinks: "Not followed or counted.",
  };
}

function summarize(values) {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  const median = ordered.length % 2 === 0
    ? (ordered[middle - 1] + ordered[middle]) / 2
    : ordered[middle];
  return {
    min: ordered[0],
    median,
    mean: values.reduce((total, value) => total + value, 0) / values.length,
    max: ordered.at(-1),
  };
}

function parseTimeOutput(contents) {
  const match = contents.trim().match(/^([\d.]+)\s+(\d+)$/);
  assert.ok(match, `GNU time returned an unexpected measurement: ${contents.trim()}`);
  return { elapsedSeconds: Number(match[1]), maxRssKiB: Number(match[2]) };
}

function inspectCheckResult(result, sampleNumber) {
  if (result.error) throw new Error(`Pilot check sample ${sampleNumber} could not run: ${result.error.message}`);
  assert.equal(result.status, 0,
    `Pilot check sample ${sampleNumber} exited ${result.status}\n${result.stderr ?? ""}\n${result.stdout ?? ""}`);
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Pilot check sample ${sampleNumber} did not return JSON: ${error.message}\n${result.stdout}`);
  }
  assert.deepEqual(report.errors, [], `Pilot check sample ${sampleNumber} reported errors`);
  assert.deepEqual(report.diagnostics, [], `Pilot check sample ${sampleNumber} reported diagnostics`);
  return report;
}

/**
 * Measure repeated installed-CLI checks for a baseline report. This records
 * timings and observations only; it does not apply a performance threshold.
 */
export async function measurePilotAnalysis({ root, cli, samples = 3 }) {
  assert.equal(typeof root, "string", "root must be a path string");
  assert.equal(typeof cli, "string", "cli must be a path string");
  assert.ok(Number.isInteger(samples) && samples > 0, "samples must be a positive integer");
  const repository = path.resolve(root);
  const cliPath = path.resolve(cli);
  assert.ok(statSync(repository).isDirectory(), `root is not a directory: ${repository}`);
  assert.ok(statSync(cliPath).isFile(), `cli is not a file: ${cliPath}`);

  const gnuTimeAvailable = existsSync(GNU_TIME) && statSync(GNU_TIME).isFile();
  const memoryAvailable = platform() === "linux" && gnuTimeAvailable;
  if (platform() === "linux") {
    assert.ok(memoryAvailable,
      `Linux pilot requires GNU time at ${GNU_TIME} to report max RSS; the executable is missing or not a file`);
  }
  const temporary = mkdtempSync(path.join(tmpdir(), "repoatlas-pilot-measurement-"));
  const measurements = [];

  try {
    for (let index = 0; index < samples; index += 1) {
      const sampleNumber = index + 1;
      const measurementPath = path.join(temporary, `time-${sampleNumber}.txt`);
      const command = [process.execPath, cliPath, "check", "--format", "json", "--full"];
      const args = memoryAvailable
        ? ["-f", "%e %M", "-o", measurementPath, "--", ...command]
        : command;
      const executable = memoryAvailable ? GNU_TIME : process.execPath;
      const executableArgs = memoryAvailable ? args : command.slice(1);
      const start = hrtime.bigint();
      const result = spawnSync(executable, executableArgs, {
        cwd: repository,
        encoding: "utf8",
        maxBuffer: MAX_OUTPUT_BYTES,
        timeout: PROCESS_TIMEOUT_MS,
        env: { ...process.env, CI: "1", NO_COLOR: "1" },
      });
      const elapsedWallMs = Number(hrtime.bigint() - start) / 1_000_000;
      const report = inspectCheckResult(result, sampleNumber);
      let time = { elapsedSeconds: null, maxRssKiB: null };
      if (memoryAvailable) time = parseTimeOutput(readFileSync(measurementPath, "utf8"));
      measurements.push({
        sample: sampleNumber,
        elapsedWallMs,
        elapsedSeconds: time.elapsedSeconds,
        maxRssKiB: time.maxRssKiB,
        exitCode: result.status,
        errorCount: report.errors.length,
        diagnosticCount: report.diagnostics.length,
      });
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }

  const cpu = cpus()[0];
  return {
    schemaVersion: 1,
    command: [process.execPath, cliPath, "check", "--format", "json", "--full"],
    samples: measurements,
    summary: {
      elapsedWallMs: summarize(measurements.map(({ elapsedWallMs }) => elapsedWallMs)),
      ...(memoryAvailable
        ? {
          maxRssKiB: summarize(measurements.map(({ maxRssKiB }) => maxRssKiB)),
          gnuTimeElapsedSeconds: summarize(measurements.map(({ elapsedSeconds }) => elapsedSeconds)),
        }
        : {}),
      correctness: "Every sample exited 0 and returned JSON with no errors or diagnostics.",
    },
    memory: {
      available: memoryAvailable,
      unit: "KiB",
      metric: memoryAvailable
        ? "GNU time %M: maximum resident set reported for the command and waited children; not aggregate concurrent process-tree memory."
        : null,
      unavailableReason: memoryAvailable ? null : "GNU time %M is measured only on Linux; this host does not provide that metric.",
    },
    repositoryScope: repositoryScope(repository),
    host: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
      os: type(),
      osRelease: release(),
      cpuModel: cpu?.model ?? null,
      cpuCount: cpus().length,
    },
    baselineOnly: true,
  };
}
