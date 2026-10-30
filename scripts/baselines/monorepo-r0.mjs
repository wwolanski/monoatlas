import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.resolve(process.argv[2] ?? "/tmp/repoatlas-monorepo-r0");
const relativeOutput = path.relative(root, output);
if (!relativeOutput || (!relativeOutput.startsWith(`..${path.sep}`) && !path.isAbsolute(relativeOutput))) {
  throw new Error("Write baseline evidence outside the checkout so report/log writes cannot change the measured input.");
}
if (existsSync(output) && readdirSync(output).length > 0) {
  throw new Error(`Evidence directory must be empty: ${output}`);
}
const costs = JSON.parse(readFileSync(new URL("../../docs/plans/monorepo-1.0.0/implementation/r0-test-costs.json", import.meta.url), "utf8"));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}
function fingerprint() {
  const files = git("ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0")
    .filter((name) => name && !name.startsWith("docs/") && !name.startsWith(".agents/")
      && !name.startsWith(".codegraph/") && name !== "AGENTS.md");
  files.push("docs/plans/monorepo-1.0.0/implementation/r0-test-costs.json", "docs/plans/monorepo-1.0.0/implementation/r0-registry-baseline.json");
  const entries = [...new Set(files)].sort().map((name) => ({
    path: name, sha256: existsSync(path.join(root, name)) ? sha256(readFileSync(path.join(root, name))) : null,
  }));
  return { sha256: sha256(JSON.stringify(entries)), files: entries };
}
mkdirSync(output, { recursive: true });
const initial = fingerprint();
const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"));
const report = {
  apiVersion: "repoatlas.monorepo-r0-baseline/v1",
  startedAt: new Date().toISOString(),
  baseRevision: git("rev-parse", "HEAD"),
  dirtyStatus: git("status", "--short"),
  input: initial,
  environment: {
    node: process.version, npm: execFileSync(npm, ["--version"], { encoding: "utf8" }).trim(),
    platform: process.platform, arch: process.arch, osRelease: os.release(),
    cpu: os.cpus()[0]?.model, cpuCount: os.cpus().length, memoryBytes: os.totalmem(),
  },
  tools: Object.fromEntries(["typescript", "eslint", "typescript-eslint", "knip", "vitest", "vite", "react", "@playwright/test"].map((name) => [name, {
    locked: lock.packages[`node_modules/${name}`]?.version ?? null,
    installed: JSON.parse(readFileSync(path.join(root, "node_modules", name, "package.json"), "utf8")).version,
  }])),
  costManifest: costs,
  gates: [],
  limitations: [
    "Full gates run sequentially on the existing installed workspace; this is not a clean npm ci or cross-platform support proof.",
    "Acceptance consumers install tarballs outside the checkout; their dependencies follow consumer manifests, not the workspace lockfile.",
    "GNU time %M is maximum reported RSS, not simultaneous total process-tree memory. Other platforms record null memory/CPU metrics.",
    "Fingerprint covers tracked and untracked nonignored repository inputs except docs, agent instructions and CodeGraph; it explicitly includes registry baseline and cost manifest. It detects before/after drift, not transient edits or a transactional filesystem snapshot.",
  ],
};
const reportPath = path.join(output, "baseline.json");
const save = () => writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
save();
for (const gate of costs.gates) {
  const logPath = path.join(output, `${gate.script.replaceAll(":", "-")}.log`);
  const timePath = `${logPath}.time`;
  const timed = process.platform === "linux" && existsSync("/usr/bin/time");
  const executable = timed ? "/usr/bin/time" : npm;
  const args = timed ? ["-f", "%e %U %S %M", "-o", timePath, "--", npm, "run", gate.script] : ["run", gate.script];
  const log = openSync(logPath, "w");
  const started = performance.now();
  console.log(`Running ${gate.script}; log: ${logPath}`);
  const result = await new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: root, stdio: ["ignore", log, log], detached: process.platform !== "win32",
      env: { ...process.env, CI: "1", NO_COLOR: "1", REPOATLAS_PILOT_REPORT: path.join(output, "readiness-pilot.json") },
    });
    let timeout = false;
    const timer = setTimeout(() => {
      timeout = true;
      if (process.platform === "win32") child.kill("SIGKILL");
      else process.kill(-child.pid, "SIGKILL");
    }, gate.timeoutMs);
    child.on("error", (error) => { clearTimeout(timer); resolve({ exitCode: null, error: error.message, timeout }); });
    child.on("close", (exitCode, signal) => { clearTimeout(timer); resolve({ exitCode, signal, timeout }); });
  });
  closeSync(log);
  const measurement = timed && existsSync(timePath)
    ? readFileSync(timePath, "utf8").trim().split("\n").at(-1)?.match(/^([\d.]+) ([\d.]+) ([\d.]+) (\d+)$/) : null;
  report.gates.push({
    script: gate.script, ...result, elapsedWallMs: performance.now() - started,
    cpuUserSeconds: measurement ? Number(measurement[2]) : null,
    cpuSystemSeconds: measurement ? Number(measurement[3]) : null,
    maxRssKiB: measurement ? Number(measurement[4]) : null,
    log: path.basename(logPath), logSha256: sha256(readFileSync(logPath)),
  });
  save();
  console.log(`${gate.script}: exit ${result.exitCode}; ${(report.gates.at(-1).elapsedWallMs / 1000).toFixed(1)} s`);
}
report.finishedAt = new Date().toISOString();
report.finalInputSha256 = fingerprint().sha256;
report.inputsUnchanged = initial.sha256 === report.finalInputSha256;
report.passed = report.inputsUnchanged && report.gates.every(({ exitCode, timeout }) => exitCode === 0 && !timeout);
save();
console.log(`R0 baseline ${report.passed ? "passed" : "failed"}: ${reportPath}`);
if (!report.passed) process.exitCode = 1;
