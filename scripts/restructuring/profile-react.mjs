import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const destination = path.join(repository, "docs/vision/implementation/analyzer/analyzer-m6/performance-profile.json");
const instrumentation = path.join(repository, "scripts/restructuring/profile-filesystem.mjs");
const milliseconds = (value) => Math.round(value * 100) / 100;

function run(executable, args, cwd, env) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024, env });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${executable} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function summarizeCpuProfile(file) {
  const profile = JSON.parse(fs.readFileSync(file, "utf8"));
  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame.functionName || "(anonymous)"]));
  const samples = new Map();
  for (const [index, nodeId] of (profile.samples ?? []).entries()) {
    const functionName = nodes.get(nodeId) ?? "(unknown)";
    const timeMs = (profile.timeDeltas?.[index] ?? 0) / 1000;
    const current = samples.get(functionName) ?? { samples: 0, selfMs: 0 };
    current.samples += 1;
    current.selfMs += timeMs;
    samples.set(functionName, current);
  }
  const functions = [...samples.entries()].map(([functionName, value]) => ({
    functionName, samples: value.samples, selfMs: milliseconds(value.selfMs),
  })).sort((left, right) => right.selfMs - left.selfMs);
  const parsing = functions.filter(({ functionName }) => /parse|tokeniz|typescript|espree|acorn|babel|ast/i.test(functionName));
  return {
    file: path.basename(file),
    durationMs: profile.endTime && profile.startTime ? milliseconds((profile.endTime - profile.startTime) / 1000) : null,
    sampledMs: milliseconds(functions.reduce((total, item) => total + item.selfMs, 0)),
    parsingCandidateMs: milliseconds(parsing.reduce((total, item) => total + item.selfMs, 0)),
    parsingCandidates: parsing.slice(0, 25),
    topSelfTime: functions.slice(0, 25),
  };
}

function summarizeFilesystem(file) {
  const record = JSON.parse(fs.readFileSync(file, "utf8"));
  const counters = Object.values(record.counters);
  return {
    pid: record.pid,
    parentPid: record.parentPid,
    operations: record.counters,
    totalCalls: counters.reduce((total, item) => total + item.calls, 0),
    totalObservedMs: milliseconds(counters.reduce((total, item) => total + item.elapsedMs, 0)),
    bytesRead: counters.reduce((total, item) => total + item.bytes, 0),
    directoryEntries: counters.reduce((total, item) => total + item.entries, 0),
  };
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
        const contents = fs.readFileSync(absolute);
        hash.update(path.relative(root, absolute).split(path.sep).join("/")).update("\0").update(contents).update("\0");
        files += 1;
        bytes += contents.length;
      }
    }
  }
  visit(root);
  return { files, bytes, sha256: hash.digest("hex") };
}

const root = path.resolve(process.argv[2] ?? "");
if (!process.argv[2] || !fs.existsSync(path.join(root, "node_modules/@repoatlas/cli/bin/repoatlas.js"))) {
  throw new Error("Pass the root of a React consumer with independently installed @repoatlas/cli and @repoatlas/analyzer packages.");
}
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-m6-profile-"));
const cli = path.join(root, "node_modules/@repoatlas/cli/bin/repoatlas.js");
try {
  const scenarios = [
    { name: "packed-react-check", args: [cli, "check", "--format", "json", "--full"] },
    { name: "analyzer-eslint-import", args: ["--input-type=module", "-e", "await import('@repoatlas/analyzer/eslint')"] },
    { name: "analyzer-eslint-config-import", args: ["--input-type=module", "-e", "await import('@repoatlas/analyzer/eslint/config')"] },
  ];
  const scenarioData = [];
  for (const scenario of scenarios) {
    const profileDirectory = path.join(scratch, scenario.name);
    fs.mkdirSync(profileDirectory);
    const nodeOptions = [process.env.NODE_OPTIONS, `--import=${pathToFileURL(instrumentation).href}`,
      "--cpu-prof", `--cpu-prof-dir=${profileDirectory}`].filter(Boolean).join(" ");
    const stdout = run(process.execPath, scenario.args, root,
      { ...process.env, NODE_OPTIONS: nodeOptions, REPOATLAS_PROFILE_DIR: profileDirectory, CI: "1", NO_COLOR: "1" });
    if (scenario.name === "packed-react-check") {
      const report = JSON.parse(stdout);
      assert.deepEqual(report.errors, [], "Profiled packed React check returned errors");
      assert.deepEqual(report.diagnostics, [], "Profiled packed React check returned diagnostics");
      scenarioData.push({ name: scenario.name, outcome: { ok: true, diagnostics: report.diagnostics.length,
        errors: report.errors.length, executors: report.execution?.records?.map(({ executor, status }) => ({ executor, status })) ?? [] } });
    } else scenarioData.push({ name: scenario.name, outcome: { import: "completed" } });
    const profileFiles = fs.readdirSync(profileDirectory).filter((name) => name.endsWith(".cpuprofile"));
    scenarioData.at(-1).processes = fs.readdirSync(profileDirectory).filter((name) => name.endsWith(".filesystem.json"))
      .map((name) => {
        const filesystem = summarizeFilesystem(path.join(profileDirectory, name));
        const cpuFile = profileFiles.find((candidate) => candidate.includes(String(filesystem.pid)));
        return { filesystem, cpu: cpuFile ? summarizeCpuProfile(path.join(profileDirectory, cpuFile)) : null };
      });
  }
  const result = {
    apiVersion: "repoatlas.m6-performance-profile/v1",
    sourceRevision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).trim(),
    node: process.version,
    platform: process.platform,
    architecture: process.arch,
    cpu: os.cpus()[0]?.model,
    consumer: "temporary independently npm-packed-installed React fixture",
    fixture: treeDigest(root),
    scenarios: scenarioData,
    methodology: {
      cpu: "Node V8 sampling profiler enabled in the CLI and inherited Node workers; candidate parser frames are selected by function-name matching and are an estimate, not precise parser-only wall time. Samples in blocking calls such as spawnSync include time waiting for children and do not represent CPU consumption.",
      filesystem: "A Node preload wraps common synchronous, callback and promise fs APIs and records call counts, returned bytes/entries and elapsed API time per process. Native operations and unwrapped APIs are not counted. Wrappers can observe nested or overlapping calls, so elapsed time and bytes can be double-counted; these are API observations, not physical syscalls or disk throughput.",
      perturbation: "Profiling adds CPU sampling and fs wrapper overhead. These results explain costs and are not used as benchmark timings.",
      workers: "Profiles and counters are collected per Node process, including workers that inherit NODE_OPTIONS.",
    },
  };
  if (process.argv.includes("--write")) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, `${JSON.stringify(result, null, 2)}\n`);
    console.log(`Wrote profile evidence to ${path.relative(repository, destination)}.`);
  } else console.log(JSON.stringify(result, null, 2));
} finally {
  if (process.env.REPOATLAS_ACCEPTANCE_KEEP === "1") console.log(`Raw profile artifacts retained at ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
