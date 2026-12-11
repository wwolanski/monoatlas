import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-analysis-scaling-"));
const consumer = path.join(scratch, "installed-consumer");
const fixture = path.join(scratch, "workspace");
const cacheDirectory = path.join(scratch, "external-import-cache");
const npm = path.join(path.dirname(process.execPath), process.platform === "win32" ? "npm.cmd" : "npm");
const offline = process.env.MONOATLAS_ACCEPTANCE_OFFLINE !== "0";
const keepScratch = process.env.MONOATLAS_SCALING_KEEP === "1";
const receiptPath = process.env.MONOATLAS_SCALING_ACCEPTANCE_RECEIPT;
const evidence = {
  apiVersion: "monoatlas.analysis-scaling-acceptance/v1",
  consumer: "installed-analyzer-and-cli-tarballs",
  offline,
  artifacts: [],
  scenarios: [],
};

function run(executable, args, cwd, acceptedStatuses = [0], timeout = 600_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status),
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout ?? ""}\nstderr:\n${result.stderr ?? ""}`);
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function jsonFile(root, relative, value) {
  return write(root, relative, `${JSON.stringify(value, null, 2)}\n`);
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function record(id, detail = {}) {
  evidence.scenarios.push({ id, status: "passed", ...detail });
}

function walkFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.isSymbolicLink()) return [];
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? walkFiles(filename) : [filename];
  });
}

function packAndInstall() {
  fs.mkdirSync(consumer, { recursive: true });
  jsonFile(consumer, "package.json", {
    name: "monoatlas-analysis-scaling-consumer", version: "1.0.0", private: true, type: "module",
  });
  const artifacts = ["analyzer", "cli"].map((name) => {
    const result = run(npm, ["pack", "--json", "--pack-destination", scratch], path.join(repository, "packages", name));
    const metadata = JSON.parse(result.stdout)[0];
    const filename = path.join(scratch, metadata.filename);
    assert.ok(fs.existsSync(filename), `npm pack did not create ${name} tarball`);
    return { name, filename, sha256: digest(fs.readFileSync(filename)), size: fs.statSync(filename).size,
      files: (metadata.files ?? []).map(({ path: relative }) => relative) };
  });
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--ignore-scripts", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...artifacts.map(({ filename }) => filename)], consumer);
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const cli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  const analyzerPackage = path.join(consumer, "node_modules/@monoatlas/analyzer/package.json");
  const analyzerEntry = consumerRequire.resolve("@monoatlas/analyzer");
  assert.ok(fs.existsSync(cli), "installed CLI must exist in the consumer");
  assert.ok(analyzerEntry.startsWith(path.join(consumer, "node_modules/@monoatlas/analyzer")),
    "analyzer must resolve from the installed consumer tarball");
  evidence.artifacts = artifacts.map(({ name, filename, sha256, size, files }) => ({
    name, filename: path.basename(filename), sha256, size, fileCount: files.length,
  }));
  evidence.versions = {
    node: process.version,
    npm: run(npm, ["--version"], consumer).stdout.trim(),
    analyzer: JSON.parse(fs.readFileSync(analyzerPackage, "utf8")).version,
    cli: JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@monoatlas/cli/package.json"), "utf8")).version,
  };
  return { cli, analyzerEntry };
}

const workspaceIds = ["base", "domain", "service", "independent"];
const packages = [
  { id: "base", workspaceId: "base", root: "packages/base", name: "@scale/base", capabilities: ["node"] },
  { id: "domain", workspaceId: "domain", root: "packages/domain", name: "@scale/domain", capabilities: ["node"] },
  { id: "service", workspaceId: "service", root: "packages/service", name: "@scale/service", capabilities: ["node"] },
  { id: "independent", workspaceId: "independent", root: "packages/independent", name: "@scale/independent", capabilities: ["node"] },
];

function createWorkspace() {
  fs.mkdirSync(fixture, { recursive: true });
  write(fixture, ".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  const config = repositoryModelConfig({ apps: [], servers: [], packages, unmanaged: [] });
  for (const [name, tool] of Object.entries(config.tooling.tools ?? {})) {
    if (name !== "output") tool.enabled = false;
  }
  config.tooling.typescript.projects = packages.map((entry) => `${entry.root}/tsconfig.json`);
  config.tooling.tools.output.format = "json";
  jsonFile(fixture, "package.json", {
    name: "monoatlas-analysis-scaling-fixture", version: "1.0.0", private: true, type: "module",
    workspaces: ["packages/*"], devDependencies: { "@typescript/native": "npm:typescript@7.0.2" },
  });
  for (const entry of packages) {
    const dependencies = entry.id === "domain" ? { "@scale/base": "1.0.0" }
      : entry.id === "service" ? { "@scale/domain": "1.0.0" } : {};
    jsonFile(fixture, `${entry.root}/package.json`, {
      name: entry.name, version: "1.0.0", private: true, type: "module", dependencies,
      exports: { ".": { types: "./src/index.ts", import: "./src/index.js", default: "./src/index.js" } },
    });
    jsonFile(fixture, `${entry.root}/tsconfig.json`, {
      compilerOptions: { noEmit: true, skipLibCheck: true }, include: ["src/**/*.ts"],
    });
    write(fixture, `${entry.root}/src/index.js`, entry.id === "base"
      ? "export const baseValue = 'base-v1';\n"
      : entry.id === "domain"
        ? "import { baseValue } from '@scale/base';\nexport const domainValue = baseValue + '-domain';\n"
        : entry.id === "service"
          ? "import { domainValue } from '@scale/domain';\nexport const serviceValue = domainValue + '-service';\n"
          : "export const independentValue = 'independent-v1';\n");
    write(fixture, `${entry.root}/src/index.ts`, entry.id === "base"
      ? "export interface BaseValue { readonly id: string }\nexport const typedBase: BaseValue = { id: 'base' };\n"
      : entry.id === "domain"
        ? "import type { BaseValue } from '@scale/base';\nexport interface DomainValue extends BaseValue { readonly label: string }\n"
        : entry.id === "service"
          ? "import type { DomainValue } from '@scale/domain';\nexport const typedService: DomainValue = { id: 'service', label: 'ok' };\n"
          : "export type IndependentValue = { readonly ready: true };\n");
  }
  write(fixture, ".monoatlas/empty.ts", "export {};\n");
  jsonFile(fixture, ".monoatlas/tsconfig.json", { compilerOptions: { noEmit: true }, include: ["empty.ts"] });
  jsonFile(fixture, ".monoatlas/config.yaml", config);
  run(npm, ["install", ...(offline ? ["--offline"] : []), "--ignore-scripts", "--no-audit", "--no-fund"], fixture);
}

function stableAnalysis(result) {
  const copy = structuredClone(result);
  const removeVolatile = (value) => {
    if (Array.isArray(value)) return value.map(removeVolatile);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/^(?:performance|timings?|cacheStats|cacheStatistics|elapsedMs|durationMs|memoryStats)$/i.test(key))
      .map(([key, item]) => [key, removeVolatile(item)]));
  };
  return removeVolatile(copy);
}

function reportOf(result) {
  return result.analysisReport ?? result.report ?? result;
}

function assertReportContract(result, selected, omitted, { full, fallback } = {}) {
  const report = reportOf(result);
  assert.equal(report.apiVersion, "monoatlas.analysis/v2", "analysis report must use the v2 contract");
  assert.deepEqual([...report.scope.selectedWorkspaceIds].sort(), ["$root", ...selected].sort());
  assert.deepEqual([...report.scope.omittedWorkspaceIds].sort(), [...omitted].sort());
  assert.equal(report.scope.full, full);
  if (fallback !== undefined) {
    const hasFallbackReasons = Array.isArray(report.scope.fallbackReasons) && report.scope.fallbackReasons.length > 0;
    assert.equal(hasFallbackReasons, fallback, "scope fallback must be explicit through fallbackReasons");
  }
  assert.match(report.evidenceFingerprint, /^[a-f0-9]{64}$/i);
  assert.ok(Array.isArray(report.errors ?? result.errors), "provider errors must remain explicit in the result");
  assert.ok(Array.isArray(report.diagnostics ?? result.diagnostics), "diagnostics must remain explicit in the result");
  return report;
}

function assertNoProviderErrors(result, scenario) {
  assert.deepEqual(reportOf(result).errors ?? result.errors, [], `${scenario} must not conceal analyzer/provider errors`);
}

function canonicalPayload(result) {
  const report = reportOf(result);
  return stableAnalysis({
    diagnostics: report.diagnostics ?? result.diagnostics,
    errors: report.errors ?? result.errors,
    analysis: result.analysis,
    selected: report.scope.selectedWorkspaceIds,
    omitted: report.scope.omittedWorkspaceIds,
    full: report.scope.full,
    fallback: report.scope.fallbackReasons,
  });
}

function cliJson(cli, args, acceptedStatuses = [0]) {
  const result = run(process.execPath, [cli, "check", ...args, "--format", "json", "--full"], fixture, acceptedStatuses);
  try { return { ...result, json: JSON.parse(result.stdout) }; }
  catch (error) { throw new Error(`Installed CLI did not emit JSON\n${result.stdout}\n${result.stderr}`, { cause: error }); }
}

function assertProviderFailureEvidence(result, code, scenario) {
  const report = reportOf(result);
  assert.equal(report.apiVersion, "monoatlas.analysis/v2", `${scenario} must preserve the v2 report`);
  assert.equal(report.ok, false, `${scenario} must not be green`);
  assert.equal(report.status, "error", `${scenario} must be represented as an error`);
  assert.ok(report.errors.some((error) => error.code === code), `${scenario} must report ${code}`);
  const records = report.execution?.records ?? [];
  assert.ok(records.some((record) => record.status === "completed" && record.executor?.integration === "native" &&
    record.executor?.rule === "workspace-graph"), `${scenario} must retain completed native workspace graph evidence`);
  assert.ok(records.some((record) => record.status === "failed" && record.executor?.integration === "composition" &&
    /^workspace-/.test(record.executor?.rule ?? "")), `${scenario} must report failed isolated provider records`);
  return { report, records };
}

async function verifyWatcher(cli) {
  const directory = path.join(scratch, "watch-cache");
  const child = spawn(process.execPath, [cli, "watch"], {
    cwd: fixture, stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, MONOATLAS_ANALYSIS_CACHE: directory },
  });
  const closed = once(child, "close");
  const deadline = setTimeout(() => child.kill("SIGTERM"), 30_000);
  const lines = createInterface({ input: child.stdout });
  let refreshStarts = 0;
  let refreshed = 0;
  let distinctChangeCount = false;
  let concurrentContext;

  const startContextRead = () => {
    const context = spawn(process.execPath, [cli, "context", "--symbol", "fromWatcherLatest", "--format", "json", "--full"], {
      cwd: fixture, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, MONOATLAS_ANALYSIS_CACHE: directory },
    });
    let stdout = "";
    let stderr = "";
    context.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    context.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    const timeout = setTimeout(() => context.kill("SIGTERM"), 10_000);
    return once(context, "close").then(([status]) => {
      clearTimeout(timeout);
      return { status, stdout, stderr };
    });
  };

  try {
    for await (const line of lines) {
      if (line.includes("detected 2 new changes")) distinctChangeCount = true;
      if (line.includes("[watch] refresh started")) {
        refreshStarts += 1;
        if (refreshStarts === 1) {
          // Two existing paths change in one burst; rewriting base exercises per-path de-duplication.
          write(fixture, "packages/base/src/index.js", "export const baseValue = 'base-v2';\nexport const fromWatcher = 'burst';\n");
          write(fixture, "packages/domain/src/index.js", "import { baseValue } from '@scale/base';\nexport const domainValue = baseValue + '-domain';\nexport const domainWatcher = 'burst';\n");
          write(fixture, "packages/base/src/index.js", "export const baseValue = 'base-v2';\nexport const fromWatcher = 'burst-final';\n");
        } else if (refreshStarts === 2) {
          // This mutation lands while the second worker is starting, so it must schedule another refresh.
          write(fixture, "packages/base/src/index.js", "export const baseValue = 'base-v2';\nexport const fromWatcher = 'burst-final';\nexport const fromWatcherLatest = 'latest';\n");
          concurrentContext = startContextRead();
        }
      }

      if (line.includes("context index refreshed")) refreshed += 1;
      if (refreshStarts < 3 || refreshed < 3 || !distinctChangeCount || !concurrentContext) continue;

      const concurrent = await concurrentContext;
      assert.equal(concurrent.status, 0,
        `installed context read during watch refresh should finish within its bound\n${concurrent.stdout}\n${concurrent.stderr}`);
      assert.equal(JSON.parse(concurrent.stdout).declaration?.name, "fromWatcherLatest");
      const db = new DatabaseSync(path.join(directory, "analysis.sqlite"), { readOnly: true });
      try {
        assert.ok(db.prepare("SELECT count(*) AS n FROM entries WHERE kind='context-index'").get().n >= 2);
      } finally { db.close(); }
      const latest = spawnSync(process.execPath, [cli, "context", "--symbol", "fromWatcherLatest", "--format", "json", "--full"], {
        cwd: fixture, encoding: "utf8", timeout: 10_000,
        env: { ...process.env, MONOATLAS_ANALYSIS_CACHE: directory },
      });
      if (latest.error) throw latest.error;
      assert.equal(latest.status, 0, `installed context lookup should succeed\n${latest.stdout}\n${latest.stderr}`);
      const report = JSON.parse(latest.stdout);
      assert.equal(report.status, "resolved", "installed context must resolve the latest edited symbol");
      assert.equal(report.declaration?.name, "fromWatcherLatest", "installed context must expose the latest file contents");
      return { refreshStarts, refreshed, distinctChangeCount, concurrentContextRead: true };
    }
    assert.fail("watch stopped before the burst and follow-up edit were indexed");
  } finally {
    clearTimeout(deadline);
    lines.close();
    child.kill("SIGTERM");
    await closed;
  }
}

function cacheFiles() {
  return walkFiles(cacheDirectory).filter((filename) => fs.statSync(filename).isFile());
}

try {
  const { cli, analyzerEntry } = packAndInstall();
  createWorkspace();
  const { analyzeRepository } = await import(pathToFileURL(analyzerEntry).href);
  assert.equal(typeof analyzeRepository, "function", "installed analyzer must expose analyzeRepository");
  const analyze = (options = {}) => analyzeRepository({ root: fixture, command: "check", ...options });

  const serial = await analyze({ scope: { mode: "selected", owners: workspaceIds }, execution: { concurrency: 1 } });
  assertNoProviderErrors(serial, "serial baseline");
  assertReportContract(serial, workspaceIds, [], { full: true });
  const parallel = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    execution: { concurrency: 4, memoryBudgetMb: 4096 } });
  assertNoProviderErrors(parallel, "parallel baseline");
  assert.equal(parallel.performance.cache.hits.servers, 1, "unchanged tasks survive a different worker budget");
  assertReportContract(parallel, workspaceIds, [], { full: true });
  assert.equal(reportOf(parallel).evidenceFingerprint, reportOf(serial).evidenceFingerprint,
    "execution concurrency must not affect the evidence fingerprint");
  assert.deepEqual(canonicalPayload(parallel), canonicalPayload(serial), "serial and parallel canonical results must match");
  assert.deepEqual(parallel.performance.stages.filter(({ name }) => name.startsWith("tools:packages:")).map(({ name }) => name),
    ["tools:packages:1", "tools:packages:2"], "parallel analysis should execute two package owner batches");
  record("serial and parallel canonical result parity", { concurrency: [1, 4], evidenceFingerprint: reportOf(serial).evidenceFingerprint });

  const selected = await analyze({ scope: { mode: "selected", owners: ["domain"] }, execution: { concurrency: 2 } });
  assertNoProviderErrors(selected, "selected owner analysis");
  assertReportContract(selected, ["domain"], ["base", "service", "independent"], { full: false });
  assert.ok((reportOf(selected).diagnostics ?? selected.diagnostics ?? []).every((item) => item.location?.file?.startsWith("packages/domain/")),
    "omitted owners must not leak diagnostics into selected-owner analysis");
  record("selected owner records omitted owners without evaluating them", { selected: ["domain"], omitted: ["base", "service", "independent"] });

  const cacheCold = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory,
    execution: { concurrency: 3, memoryBudgetMb: 512, workerMemoryMb: 128, timeoutMs: 30_000 } });
  assertNoProviderErrors(cacheCold, "cold cache analysis");
  const cacheCountCold = cacheFiles().length;
  assert.ok(cacheCountCold > 0, "opt-in import-syntax cache should populate the external cache directory");
  const cacheWarm = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory,
    execution: { concurrency: 3, memoryBudgetMb: 512, workerMemoryMb: 128, timeoutMs: 30_000 } });
  assertNoProviderErrors(cacheWarm, "warm cache analysis");
  assert.equal(cacheWarm.performance.cache.hits.graph, 1);
  assert.equal(cacheWarm.performance.cache.hits["tools:packages"], 2);
  assert.deepEqual(cacheWarm.execution, cacheCold.execution);
  assert.deepEqual(cacheWarm.coverage, cacheCold.coverage);
  assert.deepEqual(cacheWarm.unknown, cacheCold.unknown);
  assert.equal(reportOf(cacheWarm).evidenceFingerprint, reportOf(cacheCold).evidenceFingerprint,
    "warm cache use must not affect the evidence fingerprint");
  assert.deepEqual(canonicalPayload(cacheWarm), canonicalPayload(cacheCold), "cold and warm cache results must match");
  for (const file of cacheFiles()) fs.writeFileSync(file, "corrupt-cache-entry\n");
  const cacheCorrupt = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory,
    execution: { concurrency: 2 } });
  assertNoProviderErrors(cacheCorrupt, "corrupt cache recovery");
  assert.equal(reportOf(cacheCorrupt).evidenceFingerprint, reportOf(cacheCold).evidenceFingerprint,
    "cache corruption recovery must preserve the evidence fingerprint");
  assert.deepEqual(canonicalPayload(cacheCorrupt), canonicalPayload(cacheCold), "corrupt cache recovery must preserve canonical results");
  record("external cache cold, warm and corrupt recovery parity", { cacheEntries: cacheCountCold });

  const updateChecks = [];
  const observeFreshChange = async (id, update) => {
    update();
    const after = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory, execution: { concurrency: 2 } });
    assertNoProviderErrors(after, `${id} updated analysis`);
    updateChecks.push({ id, fingerprint: reportOf(after).evidenceFingerprint });
    return after;
  };
  const beforeSource = reportOf(cacheCorrupt).evidenceFingerprint;
  const afterSource = await observeFreshChange("source", () => write(fixture, "packages/base/src/index.js", "export const baseValue = 'base-v2';\n"));
  assert.notEqual(reportOf(afterSource).evidenceFingerprint, beforeSource, "source update must be observed freshly");
  const afterConfig = await observeFreshChange("config", () => {
    const config = JSON.parse(fs.readFileSync(path.join(fixture, ".monoatlas/config.yaml"), "utf8"));
    config.packages.independent.policy.typeLocality = !config.packages.independent.policy.typeLocality;
    jsonFile(fixture, ".monoatlas/config.yaml", config);
  });
  assert.notEqual(reportOf(afterConfig).evidenceFingerprint, reportOf(afterSource).evidenceFingerprint, "config update must be observed freshly");
  const afterExports = await observeFreshChange("exports", () => {
    const filename = path.join(fixture, "packages/base/package.json");
    const manifest = JSON.parse(fs.readFileSync(filename, "utf8"));
    manifest.exports["."].default = "./src/alternate.js";
    write(fixture, "packages/base/src/alternate.js", "export const alternateValue = 'alternate';\n");
    jsonFile(fixture, "packages/base/package.json", manifest);
  });
  assert.notEqual(reportOf(afterExports).evidenceFingerprint, reportOf(afterConfig).evidenceFingerprint, "exports update must be observed freshly");
  const afterLock = await observeFreshChange("lockfile", () => {
    const filename = path.join(fixture, "package-lock.json");
    const lock = JSON.parse(fs.readFileSync(filename, "utf8"));
    lock.packages["packages/base"].version = "1.0.1";
    jsonFile(fixture, "package-lock.json", lock);
  });
  assert.notEqual(reportOf(afterLock).evidenceFingerprint, reportOf(afterExports).evidenceFingerprint, "lockfile update must be observed freshly");
  record("source, config, exports and lockfile changes invalidate cached observations", { updates: updateChecks });

  const affected = await analyze({ scope: { mode: "affected", paths: ["packages/base/src/index.js"] }, execution: { concurrency: 3 } });
  assertNoProviderErrors(affected, "affected reverse closure");
  const affectedOwners = reportOf(affected).scope.selectedWorkspaceIds;
  assert.deepEqual([...affectedOwners].sort(), ["$root", "base", "domain", "service"].sort(),
    "affected scope must include the changed owner and transitive reverse dependents");
  assert.deepEqual([...reportOf(affected).scope.omittedWorkspaceIds].sort(), ["independent"]);
  record("affected scope includes transitive reverse dependency closure", { path: "packages/base/src/index.js", selected: affectedOwners });

  const configPath = path.join(fixture, ".monoatlas/config.yaml");
  const cleanConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const exceptionConfig = structuredClone(cleanConfig);
  // The base owner keeps this narrow DEPS-003 warning exception for its fixture path; it must never absorb provider resolution failures.
  exceptionConfig.tooling.rules["DEPS-003"] = {
    enabled: true, severity: "warning", options: {}, exceptions: ["packages/base/**"],
  };
  jsonFile(fixture, ".monoatlas/config.yaml", exceptionConfig);
  fs.rmSync(path.join(fixture, "packages/base/src/index.js"));
  const deleted = await analyze({ scope: { mode: "affected", paths: ["packages/base/src/index.js"] }, execution: { concurrency: 2 } });
  assert.ok((reportOf(deleted).errors ?? []).some((error) => error.stage === "workspace-resolver" && error.code === "missing-artifact"),
    "deleting an exported source must remain an explicit workspace-resolution error");
  assertReportContract(deleted, workspaceIds, [], { full: true, fallback: true });
  assert.ok(reportOf(deleted).scope.fallbackReasons.some((reason) => /workspace-graph|unknown-target|prerequisite/i.test(String(reason))),
    "deleted source with unknown graph targets must explain its conservative full fallback");
  const cliDeleted = cliJson(cli, ["--affected", "packages/base/src/index.js"], [1, 2]);
  assert.notEqual(cliDeleted.status, 0, "installed CLI must not exit successfully when an analysis provider reports an error");
  assert.ok((reportOf(cliDeleted.json).errors ?? []).some((error) => error.stage === "workspace-resolver" && error.code === "missing-artifact"),
    "installed CLI JSON must preserve the provider error");
  jsonFile(fixture, ".monoatlas/config.yaml", cleanConfig);
  write(fixture, "packages/base/src/index.js", "export const baseValue = 'base-restored';\n");
  const fallback = await analyze({ scope: { mode: "affected", paths: ["unmapped/unknown.js"] }, execution: { concurrency: 2 } });
  assertNoProviderErrors(fallback, "unknown-edge fallback");
  assertReportContract(fallback, workspaceIds, [], { full: true, fallback: true });
  record("path exception cannot suppress provider errors; deleted source reports full fallback", {
    exception: { ruleId: "DEPS-003", severity: "warning", paths: ["packages/base/**"] },
    deletedPath: "packages/base/src/index.js", deletedFallbackReasons: reportOf(deleted).scope.fallbackReasons,
    cliErrorExit: cliDeleted.status, unknownPath: "unmapped/unknown.js",
  });

  const cliSelected = cliJson(cli, ["--owner", "domain", "--workers", "2", "--memory-budget", "512", "--worker-memory", "128", "--timeout", "30000"]);
  assert.deepEqual(reportOf(cliSelected.json).errors ?? cliSelected.json.errors, [], "installed CLI must expose no hidden provider errors");
  const limits = cliSelected.json.performance.resources;
  assert.deepEqual([limits.concurrency, limits.memoryBudgetMb, limits.workerMemoryMb, limits.capacity], [2, 512, 128, 2]);
  assert.deepEqual(limits.automatic, []);
  assertReportContract(cliSelected.json, ["domain"], ["base", "service", "independent"], { full: false });
  const cliAffected = cliJson(cli, ["--affected", "packages/base/src/index.js"]);
  const automatic = cliAffected.json.performance.resources;
  assert.ok(automatic.capacity >= 1 && automatic.capacity <= automatic.processors);
  assert.ok(automatic.capacity * automatic.workerMemoryMb <= automatic.memoryBudgetMb);
  assert.deepEqual(automatic.automatic, ["concurrency", "memoryBudgetMb", "workerMemoryMb"]);
  assert.deepEqual(reportOf(cliAffected.json).errors ?? cliAffected.json.errors, []);
  assert.deepEqual([...reportOf(cliAffected.json).scope.selectedWorkspaceIds].sort(), ["$root", "base", "domain", "service"].sort());
  record("installed CLI JSON schema and owner/affected flags", { selectedOwner: "domain", affectedPath: "packages/base/src/index.js" });

  const originalConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const warningConfig = structuredClone(originalConfig);
  warningConfig.tooling.tools.typecheck.enabled = true;
  warningConfig.tooling.tools.typecheck.projects = [".monoatlas/tsconfig.json", "packages/base/tsconfig.json"];
  warningConfig.tooling.rules["TYPECHECK-001"] = { enabled: true, severity: "warning", options: {}, exceptions: [] };
  jsonFile(fixture, ".monoatlas/config.yaml", warningConfig);
  const originalBaseTypes = fs.readFileSync(path.join(fixture, "packages/base/src/index.ts"), "utf8");
  write(fixture, "packages/base/src/index.ts", `${originalBaseTypes}const warningOnly: string = 1;\n`);
  const cliWarning = cliJson(cli, ["--owner", "base"], [0]);
  const repeatedWarning = cliJson(cli, ["--owner", "base"], [0]);
  assert.ok(repeatedWarning.json.performance.cache.hits["typecheck-project"] > 0);
  assert.equal(repeatedWarning.json.evidenceFingerprint, cliWarning.json.evidenceFingerprint);
  assert.deepEqual(repeatedWarning.json.diagnostics, cliWarning.json.diagnostics);
  assert.deepEqual(reportOf(cliWarning.json).errors ?? cliWarning.json.errors, [], "warning-only CLI check must have no provider errors");
  assert.equal(cliWarning.json.ok, true, "warning-only CLI check remains successful");
  assert.ok((reportOf(cliWarning.json).diagnostics ?? []).some((diagnostic) =>
    diagnostic.ruleId === "TYPECHECK-001" && diagnostic.severity === "warning"),
  "installed CLI JSON must preserve a TYPECHECK-001 warning");
  write(fixture, "packages/base/src/index.ts", originalBaseTypes);
  jsonFile(fixture, ".monoatlas/config.yaml", originalConfig);
  record("installed CLI warnings remain visible without failing exit status", { exitStatus: cliWarning.status, ruleId: "TYPECHECK-001" });

  const typed = structuredClone(originalConfig);
  typed.tooling.tools.typecheck.enabled = true;
  typed.tooling.tools.typecheck.projects = [".monoatlas/tsconfig.json", ...typed.tooling.typescript.projects];
  jsonFile(fixture, ".monoatlas/config.yaml", typed);
  const typecheck = () => analyze({ command: "typecheck", scope: { mode: "selected", owners: ["service"] } });
  const cleanTypes = await typecheck();
  assertNoProviderErrors(cleanTypes, "transitive typecheck");
  assert.deepEqual(cleanTypes.diagnostics, []);
  assert.ok((await typecheck()).performance.cache.hits["typecheck-project"] > 0);
  write(fixture, "packages/base/src/index.ts", "export interface BaseValue { readonly id: number }\n");
  const changedTypes = await typecheck();
  assertNoProviderErrors(changedTypes, "transitive typecheck after change");
  assert.ok(changedTypes.diagnostics.some((item) => item.ruleId === "TYPECHECK-001" &&
    item.location.file === "packages/service/src/index.ts"), "a changed public type must invalidate the unedited consumer");
  assert.equal((await typecheck()).evidenceFingerprint, changedTypes.evidenceFingerprint);
  write(fixture, "packages/base/src/index.ts", originalBaseTypes);
  jsonFile(fixture, ".monoatlas/config.yaml", originalConfig);
  record("a public type change invalidates a cached transitive consumer");

  const controller = new AbortController();
  let sourceChangedDuringRun = false;
  setTimeout(() => {
    write(fixture, "packages/base/src/index.js", "export const baseValue = 'changed-during-analysis';\n");
    sourceChangedDuringRun = true;
    controller.abort(new Error("acceptance cancellation"));
  }, 1);
  const cancellationResult = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    execution: { concurrency: 1 }, signal: controller.signal });
  const cancellation = assertProviderFailureEvidence(cancellationResult, "PROVIDER_CANCELLED", "API signal cancellation");
  assert.equal(sourceChangedDuringRun, true, "the source mutation must occur while the API analysis is in flight");
  record("API signal cancellation retains native evidence and reports failed isolated providers", {
    sourceChangedDuringRun,
    errors: cancellation.report.errors.map(({ code }) => code),
    retainedNativeEvidenceRecords: cancellation.records.filter(({ status, executor }) => status === "completed" && executor.integration === "native").length,
    failedIsolatedProviderRecords: cancellation.records.filter(({ status, executor }) => status === "failed" && executor.integration === "composition").length,
  });

  const timeoutResult = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    execution: { concurrency: 1, timeoutMs: 1 } });
  const timeout = assertProviderFailureEvidence(timeoutResult, "PROVIDER_TIMEOUT", "tiny execution timeout");
  record("tiny execution timeout retains native evidence and reports failed isolated providers", {
    errors: timeout.report.errors.map(({ code }) => code),
    retainedNativeEvidenceRecords: timeout.records.filter(({ status, executor }) => status === "completed" && executor.integration === "native").length,
    failedIsolatedProviderRecords: timeout.records.filter(({ status, executor }) => status === "failed" && executor.integration === "composition").length,
  });

  const watcher = await verifyWatcher(cli);
  record("installed watcher coalesces burst edits and indexes a follow-up edit during refresh", watcher);
  evidence.status = "passed";
  evidence.receipt = {
    fixtureOwners: workspaceIds,
    fixtureChain: ["base -> domain -> service", "independent"],
    fixtureLanguages: ["JavaScript", "TypeScript"],
    executionEvidence: "This installed-consumer check retains completed native workspace-graph evidence before provider dispatch and records failed isolated providers; isolated peer retention is covered by focused pool tests and injected-output application integration.",
    sourceTreeSha256: digest(walkFiles(fixture).filter((file) => !file.startsWith(path.join(fixture, ".monoatlas", ".cache") + path.sep)).sort().map((filename) => `${path.relative(fixture, filename)}\0${fs.readFileSync(filename).toString("base64")}`).join("\n")),
    scenarios: evidence.scenarios.map(({ id }) => id),
  };
  if (receiptPath) {
    fs.mkdirSync(path.dirname(path.resolve(receiptPath)), { recursive: true });
    fs.writeFileSync(path.resolve(receiptPath), `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.log(JSON.stringify(evidence, null, 2));
} catch (error) {
  evidence.status = "failed";
  evidence.failure = { name: error.name, message: error.message, stack: error.stack };
  if (receiptPath) {
    fs.mkdirSync(path.dirname(path.resolve(receiptPath)), { recursive: true });
    fs.writeFileSync(path.resolve(receiptPath), `${JSON.stringify(evidence, null, 2)}\n`);
  }
  console.error(JSON.stringify(evidence, null, 2));
  process.exitCode = 1;
} finally {
  if (!keepScratch && evidence.status === "passed") fs.rmSync(scratch, { recursive: true, force: true });
}
