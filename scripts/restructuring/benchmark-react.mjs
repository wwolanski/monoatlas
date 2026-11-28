import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const destination = path.join(repository, "docs/vision/implementation/analyzer/analyzer-m6/performance.json");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const milliseconds = (value) => Math.round(value * 100) / 100;
const sampleHelper = `import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
const started = performance.now();
const { runRepoAtlas } = await import("@repoatlas/cli");
const imported = performance.now();
let output = "";
const result = await runRepoAtlas({ argv: ["check", "--format=json", "--full"], write: (value) => { output = value; } });
const completed = performance.now();
const report = JSON.parse(output);
if (!result.ok || report.errors.length || report.diagnostics.length) {
  throw new Error("Packed React check failed: " + JSON.stringify({ errors: report.errors, diagnostics: report.diagnostics }));
}
const outcome = { ok: result.ok, diagnostics: report.diagnostics.length, errors: report.errors.length,
  execution: report.execution?.records?.map(({ executor, status }) => ({ executor, status })) ?? [] };
const digest = createHash("sha256").update(JSON.stringify(outcome)).digest("hex");
const mib = (bytes) => Math.round(bytes / 1024 / 1024 * 100) / 100;
console.log(JSON.stringify({ importMs: imported - started, checkMs: completed - imported,
  totalMs: completed - started, ok: result.ok,
  rssMiB: mib(process.memoryUsage().rss), peakRssMiB: mib(process.resourceUsage().maxRSS * 1024),
  outcomeSha256: digest, ...outcome }));
`;

function run(executable, args, cwd, timeout = 180_000) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", timeout,
    maxBuffer: 16 * 1024 * 1024, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function treeDigest(root) {
  const hash = createHash("sha256");
  let files = 0;
  let bytes = 0;
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile()) {
        const relative = path.relative(root, absolute).split(path.sep).join("/");
        const contents = fs.readFileSync(absolute);
        hash.update(relative).update("\0").update(contents).update("\0");
        files += 1;
        bytes += contents.length;
      }
    }
  }
  visit(root);
  return { files, bytes, sha256: hash.digest("hex") };
}

function summarize(samples) {
  const sorted = samples.map(({ totalMs }) => totalMs).sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return { medianMs: milliseconds(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2),
    minMs: milliseconds(sorted[0]), maxMs: milliseconds(sorted.at(-1)) };
}

function checkSample(samplePath, root) {
  const measurement = JSON.parse(run(process.execPath, [samplePath], root));
  assert.equal(measurement.ok, true, "Packed React check returned ok=false");
  assert.equal(measurement.diagnostics, 0, "Packed React check returned diagnostics");
  assert.equal(measurement.errors, 0, "Packed React check returned errors");
  return Object.fromEntries(Object.entries(measurement).map(([key, value]) =>
    [key, ["importMs", "checkMs", "totalMs"].includes(key) ? milliseconds(value) : value]));
}

async function benchmark(runs, keep) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-m6-react-benchmark-"));
  const consumer = path.join(scratch, "consumer");
  fs.mkdirSync(consumer);
  let passed = false;
  try {
    run("git", ["init", "--quiet"], consumer);
    run(process.execPath, [path.join(repository, "packages/cli/bin/repoatlas.js"), "seed", "--feature", "orders"], consumer);
    const tarballs = ["analyzer", "cli"].map((name) => {
      const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch], path.join(repository, "packages", name)));
      return path.join(scratch, packed[0].filename);
    });
    run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
      ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], consumer, 300_000);
    const samplePath = path.join(consumer, "node_modules/.cache/repoatlas-m6-check-sample.mjs");
    fs.mkdirSync(path.dirname(samplePath), { recursive: true });
    fs.writeFileSync(samplePath, sampleHelper);
    const analyzerManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@repoatlas/analyzer/package.json"), "utf8"));
    const cliManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@repoatlas/cli/package.json"), "utf8"));
    const fixture = treeDigest(consumer);
    const samples = [];
    for (let index = 0; index < runs; index += 1) samples.push(checkSample(samplePath, consumer));
    passed = true;
    return {
      apiVersion: "repoatlas.m6-react-performance/v1",
      sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
      node: process.version,
      npm: execFileSync(npm, ["--version"], { cwd: consumer, encoding: "utf8" }).trim(),
      platform: process.platform,
      architecture: process.arch,
      cpu: os.cpus()[0]?.model,
      runs,
      packages: { analyzer: analyzerManifest.version, cli: cliManifest.version },
      fixture,
      methodology: {
        consumer: "Generated React Vite orders seed; analyzer and CLI are independently npm-packed and installed into a temporary consumer with its declared dependencies.",
        process: "One fresh Node helper process per full check imports the independently installed @repoatlas/cli and calls its public runRepoAtlas API with check. The helper CWD is the consumer; the bin shim and Node process startup are excluded. Package installation and seed generation are outside timed samples.",
        timing: "totalMs includes analyzer/CLI imports, filesystem inspection, configured checks and child workers inside one fresh Node process. Node process startup is excluded. OS filesystem caches are not flushed; importMs and checkMs split totalMs.",
        memory: "rssMiB is the sample helper process RSS after the check; peakRssMiB is that same process maximum RSS. Worker subprocess memory is not summed.",
        outcome: "Every sample must return ok=true with empty errors and diagnostics. outcomeSha256 fingerprints the stable status, diagnostics/errors counts and executor/status records.",
      },
      samples,
      statistics: summarize(samples),
    };
  } finally {
    if (keep || process.env.REPOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
      console.log(`React benchmark consumer retained at ${consumer}`);
    } else fs.rmSync(scratch, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
const write = args.includes("--write");
const keep = args.includes("--keep");
const runArguments = args.filter((argument) => !["--write", "--keep"].includes(argument));
if (runArguments.length && (runArguments.length !== 2 || runArguments[0] !== "--runs")) {
  throw new Error("Use [--write] [--keep] [--runs N]. The default is five fresh-process full checks.");
}
const runs = runArguments.length ? Number(runArguments[1]) : 5;
if (!Number.isInteger(runs) || runs < 1 || runs > 20) throw new Error("runs must be an integer between 1 and 20.");
const result = await benchmark(runs, keep);
if (write) {
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`Recorded ${runs} packed React full-check samples in ${path.relative(repository, destination)}.`);
} else console.log(JSON.stringify(result, null, 2));
