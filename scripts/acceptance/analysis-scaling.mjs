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
import { pathToFileURL } from "node:url";
import { repositoryModelConfig } from "./fixtures/repository-model.mjs";
import { packageArchive } from "./package-archive.mjs";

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

function linuxInotifyWatchCount(pid) {
  if (process.platform !== "linux" || !pid) return null;
  try {
    let count = 0;
    for (const descriptor of fs.readdirSync(`/proc/${pid}/fd`)) {
      const link = fs.readlinkSync(`/proc/${pid}/fd/${descriptor}`);
      if (!link.startsWith("anon_inode:inotify")) continue;
      const fdinfo = fs.readFileSync(`/proc/${pid}/fdinfo/${descriptor}`, "utf8");
      count += [...fdinfo.matchAll(/^inotify wd:/gm)].length;
    }
    return count;
  } catch {
    return null;
  }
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
    const { filename, metadata } = packageArchive(name, scratch);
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
      ? "export const typedBase: { readonly id: string } = { id: 'base' };\n"
      : entry.id === "domain"
        ? "import type { typedBase } from '@scale/base';\nexport declare const typedDomain: typeof typedBase & { readonly label: string };\n"
        : entry.id === "service"
          ? "import type { typedDomain } from '@scale/domain';\nexport const typedService: typeof typedDomain = { id: 'service', label: 'ok' };\n"
          : "export const typedIndependent = { ready: true } as const;\n");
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
  const startedAt = performance.now();
  const rssBeforeBytes = process.memoryUsage().rss;
  const child = spawn(process.execPath, [cli, "watch"], {
    cwd: fixture, stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, MONOATLAS_ANALYSIS_CACHE: directory },
  });
  const closed = once(child, "close");
  const deadline = setTimeout(() => child.kill("SIGTERM"), 30_000);
  const lines = createInterface({ input: child.stdout });
  let refreshStarts = 0;
  let refreshed = 0;
  let finalContextRefreshObserved = false;
  let distinctChangeCount = false;
  let concurrentContext;
  const transcript = [];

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
      transcript.push(line);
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

      if (line.includes("context index refreshed")) {
        refreshed += 1;
        if (refreshStarts >= 3) finalContextRefreshObserved = true;
      }
      if (refreshStarts < 3 || !finalContextRefreshObserved || !distinctChangeCount || !concurrentContext) continue;

      const concurrent = await concurrentContext;
      assert.equal(concurrent.status, 0,
        `installed context read during watch refresh should finish within its bound\n${concurrent.stdout}\n${concurrent.stderr}`);
      assert.equal(JSON.parse(concurrent.stdout).declaration?.name, "fromWatcherLatest");
      const db = new DatabaseSync(path.join(directory, "analysis.sqlite"), { readOnly: true });
      try {
        assert.ok(db.prepare("SELECT count(*) AS n FROM entries WHERE kind='context-index'").get().n >= 1,
          "the final watcher generation must leave a context-index cache entry");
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
      return {
        refreshStarts, refreshed, finalContextRefreshObserved, distinctChangeCount, concurrentContextRead: true,
        measuredMs: performance.now() - startedAt,
        processRssBytes: { before: rssBeforeBytes, after: process.memoryUsage().rss },
        watcherProcesses: 1,
      };
    }
    assert.fail(`watch stopped before the final burst generation was indexed: ${JSON.stringify({
      refreshStarts, refreshed, finalContextRefreshObserved, distinctChangeCount,
      concurrentContextReadStarted: Boolean(concurrentContext), transcript: transcript.slice(-40),
    }, null, 2)}`);
  } finally {
    clearTimeout(deadline);
    lines.close();
    child.kill("SIGTERM");
    await closed;
  }
}

async function verifySelectionWatcher(cli, profile) {
  const directory = path.join(scratch, `selection-watch-cache-${profile}`);
  const startedAt = performance.now();
  const rssBeforeBytes = process.memoryUsage().rss;
  const child = spawn(process.execPath, [cli, "watch"], {
    cwd: fixture, stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, MONOATLAS_ANALYSIS_CACHE: directory },
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const nestedIgnored = "packages/independent/src/nested/drop.generated.ts";
  const stillIgnored = "packages/independent/src/ignored.generated.ts";
  const indexOnlyFilename = path.join(fixture, stillIgnored);
  const indexOnlyBytesBeforeUpdate = digest(fs.readFileSync(indexOnlyFilename));
  let refreshes = 0;
  let nestedRuleChanged = false;
  let indexOnlyChanged = false;
  let finalContextRefreshObserved = false;
  let inotifyWatchesAtStart = null;
  let inotifyWatchesAtFinal = null;
  const transcript = [];
  const timeout = setTimeout(() => child.kill("SIGTERM"), 60_000);
  try {
    await new Promise((resolve, reject) => {
      lines.on("line", (line) => {
        transcript.push(line);
        if (!line.includes("context index refreshed")) return;
        refreshes += 1;
        if (refreshes === 1) inotifyWatchesAtStart = linuxInotifyWatchCount(child.pid);
        if (refreshes === 1) {
          write(fixture, "packages/independent/src/nested/.gitignore", "*.generated.ts\n!keep.generated.ts\n!drop.generated.ts\n");
          nestedRuleChanged = true;
        } else if (refreshes === 2) {
          run("git", ["add", "-f", stillIgnored], fixture);
          assert.equal(digest(fs.readFileSync(indexOnlyFilename)), indexOnlyBytesBeforeUpdate,
            "the index-only watcher mutation must not change source bytes");
          indexOnlyChanged = true;
        } else if (refreshes >= 3) {
          finalContextRefreshObserved = true;
          inotifyWatchesAtFinal = linuxInotifyWatchCount(child.pid);
          resolve();
        }
      });
      child.once("error", reject);
      child.once("close", (status) => {
        if (refreshes < 3) reject(new Error(`selection watcher exited ${status} after ${refreshes} refreshes`));
      });
    });
    assert.equal(nestedRuleChanged, true, "watch must refresh after a nested rule opens a path");
    assert.equal(indexOnlyChanged, true, "watch must refresh after index membership changes with source bytes unchanged");
    assert.equal(finalContextRefreshObserved, true, "the final watcher generation must publish context after the index-only update");
    const opened = JSON.parse(run(process.execPath,
      [cli, "inspect", nestedIgnored, "--format", "json", "--full"], fixture, [0, 1]).stdout);
    assert.deepEqual(opened.fileSelection, { path: nestedIgnored, visible: true, tracked: false, reason: "reincluded",
      rule: { path: path.join(fixture, "packages/independent/src/nested/.gitignore"), line: 3, pattern: "!drop.generated.ts" } },
    "the nested rule must select the untracked target through its own negation");
    const indexOpened = JSON.parse(run(process.execPath,
      [cli, "inspect", stillIgnored, "--format", "json", "--full"], fixture, [0, 1]).stdout);
    assert.deepEqual(indexOpened.fileSelection, { path: stillIgnored, visible: true, tracked: true, reason: "tracked",
      rule: { path: path.join(fixture, ".gitignore"), line: 4, pattern: "*.generated.ts" } },
      "the index-only update must select a second file that remains matched by the root ignore rule");
    return {
      refreshes, nestedRuleChanged, indexOnlyChanged, finalContextRefreshObserved,
      measuredMs: performance.now() - startedAt,
      processRssBytes: { before: rssBeforeBytes, after: process.memoryUsage().rss },
      watcherProcesses: 1,
      inotifyWatchDescriptors: { initialRefresh: inotifyWatchesAtStart, finalRefresh: inotifyWatchesAtFinal },
      finalSelection: { nestedRuleOpened: opened.fileSelection, indexOnlyOpened: indexOpened.fileSelection },
    };
  } finally {
    clearTimeout(timeout);
    lines.close();
    child.kill("SIGTERM");
    await closed.catch(() => {});
    run("git", ["rm", "--cached", "--quiet", "--ignore-unmatch", stillIgnored], fixture);
    write(fixture, "packages/independent/src/nested/.gitignore", "*.generated.ts\n!keep.generated.ts\n");
  }
}

function cacheFiles() {
  return walkFiles(cacheDirectory).filter((filename) => fs.statSync(filename).isFile());
}

async function verifyGitignoreSelection(cli, analyze, getAgentContext) {
  // Use a real index so the fixture distinguishes tracked files from ignored
  // untracked files even though both match the same Git pattern.
  const originalGitignore = fs.readFileSync(path.join(fixture, ".gitignore"), "utf8");
  write(fixture, ".gitignore", `node_modules/\n${originalGitignore}`);
  run("git", ["init", "--quiet"], fixture);
  run("git", ["config", "user.email", "acceptance@monoatlas.invalid"], fixture);
  run("git", ["config", "user.name", "MonoAtlas acceptance"], fixture);
  run("git", ["add", "-A"], fixture);
  run("git", ["commit", "--quiet", "-m", "acceptance baseline"], fixture);

  const configPath = path.join(fixture, ".monoatlas/config.yaml");
  const initialConfig = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const disabledConfig = structuredClone(initialConfig);
  disabledConfig.tooling.respectGitignore = false;
  jsonFile(fixture, ".monoatlas/config.yaml", disabledConfig);

  write(fixture, ".gitignore", `node_modules/\n${originalGitignore}*.generated.ts\nlarge-generated/\n`);
  const tracked = "packages/independent/src/tracked.generated.ts";
  const ignored = "packages/independent/src/ignored.generated.ts";
  const rootRuleLine = originalGitignore.split(/\r?\n/).filter(Boolean).length + 2;
  const nestedIgnored = "packages/independent/src/nested/drop.generated.ts";
  const nestedVisible = "packages/independent/src/nested/keep.generated.ts";
  write(fixture, tracked, 'import { baseValue } from "@scale/base";\nexport const trackedGenerated = baseValue;\n');
  write(fixture, ignored, 'import { baseValue } from "@scale/base";\nexport const ignoredGenerated = baseValue;\n');
  write(fixture, "packages/independent/src/nested/.gitignore", "*.generated.ts\n!keep.generated.ts\n");
  write(fixture, nestedIgnored, "export const nestedDrop = true;\n");
  write(fixture, nestedVisible, "export const nestedKeep = true;\n");
  const ignoredTree = "packages/independent/large-generated";
  run("git", ["add", "-f", tracked], fixture);
  run("git", ["add", "packages/independent/src/nested/.gitignore"], fixture);
  const visibleUntracked = run("git", ["ls-files", "--others", "--exclude-per-directory=.gitignore", "--", nestedVisible], fixture);
  assert.ok(visibleUntracked.stdout.split(/\r?\n/).includes(nestedVisible),
    "nested negation must keep its target visible as an untracked path");
  run("git", ["check-ignore", "-q", nestedVisible], fixture, [1]);

  const legacy = await analyze({ scope: { mode: "selected", owners: workspaceIds } });
  assertNoProviderErrors(legacy, "respectGitignore false");
  assert.equal(reportOf(legacy).workspace.selection.status, "disabled");
  assert.ok(!reportOf(legacy).workspace.excluded.some(({ path: item }) => item === ignored));
  const missingDependency = (result, file) => reportOf(result).diagnostics.some(({ ruleId, location }) =>
    ruleId === "DEPS-003" && location.file === file);
  assert.ok(missingDependency(legacy, ignored) && missingDependency(legacy, tracked),
    "legacy discovery must expose the same undeclared dependency in both generated sources");

  const enabledConfig = structuredClone(disabledConfig);
  enabledConfig.tooling.respectGitignore = true;
  jsonFile(fixture, ".monoatlas/config.yaml", enabledConfig);
  const withoutTreeStartedAt = performance.now();
  const noTreeCacheDirectory = path.join(scratch, "selection-cache-without-tree");
  const withoutTree = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    cacheDirectory: noTreeCacheDirectory, execution: { concurrency: 2 } });
  const withoutTreeDurationMs = performance.now() - withoutTreeStartedAt;
  assertNoProviderErrors(withoutTree, "Git selection without ignored output tree");
  const withoutTreeWarmStartedAt = performance.now();
  const withoutTreeWarm = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    cacheDirectory: noTreeCacheDirectory, execution: { concurrency: 2 } });
  const withoutTreeWarmDurationMs = performance.now() - withoutTreeWarmStartedAt;
  assertNoProviderErrors(withoutTreeWarm, "Git selection warm cache without ignored output tree");
  assert.deepEqual(canonicalPayload(withoutTreeWarm), canonicalPayload(withoutTree),
    "warm cache must preserve the no-tree semantic result");
  assert.deepEqual(reportOf(withoutTreeWarm).workspace.selection, reportOf(withoutTree).workspace.selection,
    "warm cache must preserve no-tree selection identity and counts");
  for (let index = 0; index < 256; index += 1) {
    write(fixture, `${ignoredTree}/chunk-${String(index).padStart(3, "0")}.generated.ts`, "export {};\n");
  }
  const rssBeforeBytes = process.memoryUsage().rss;
  const coldStartedAt = performance.now();
  const selectionCacheDirectory = path.join(scratch, "selection-cache");
  const cold = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: selectionCacheDirectory,
    execution: { concurrency: 2 } });
  const coldDurationMs = performance.now() - coldStartedAt;
  const coldRssBytes = process.memoryUsage().rss;
  assertNoProviderErrors(cold, "Git selection cold cache");
  const report = reportOf(cold);
  assert.equal(report.workspace.selection.status, "git");
  assert.deepEqual(report.workspace.files, reportOf(withoutTree).workspace.files, "ignored output must preserve selected file subjects");
  assert.deepEqual(canonicalPayload(cold), canonicalPayload(withoutTree), "unrelated ignored products must preserve analysis conclusions");
  assert.equal(report.workspace.selection.counts.visitedDirectories, reportOf(withoutTree).workspace.selection.counts.visitedDirectories);
  assert.ok(report.workspace.selection.digest);
  assert.equal(report.coverage.selection.status, report.workspace.selection.status,
    "coverage must expose the workspace selection status");
  assert.equal(report.coverage.selection.digest, report.workspace.selection.digest,
    "coverage must expose the workspace selection digest");
  assert.ok(report.workspace.selection.ruleFiles.some((file) => file.endsWith(".gitignore")));
  assert.ok(report.workspace.selection.indexPaths.some((indexPath) => path.basename(indexPath) === "index"),
    "the selection summary must identify the active Git index path");
  assert.ok(report.workspace.excluded.some(({ path: item, reason }) => item === ignored && reason === "gitignore"),
    "an untracked ignored source must be listed with its Git reason");
  assert.ok(report.workspace.excluded.some(({ path: item, reason }) => item === nestedIgnored && reason === "gitignore"),
    "nested Git rules must exclude a matching source");
  assert.ok(!report.workspace.excluded.some(({ path: item }) => item === tracked),
    "a tracked source remains in the selected inventory when it matches .gitignore");
  assert.ok(missingDependency(cold, tracked) && !missingDependency(cold, ignored),
    "only the tracked source remains a subject of the undeclared dependency requirement");
  assert.ok(!report.workspace.excluded.some(({ path: item }) => item === nestedVisible),
    "a nested exception must reopen its matching source");
  const installedCheck = cliJson(cli, [], [0, 1]);
  assert.equal(reportOf(installedCheck.json).workspace.selection.digest, report.workspace.selection.digest,
    "installed CLI and the installed analyzer must use the same path-selection generation");
  assert.ok(reportOf(installedCheck.json).workspace.excluded.some(({ path: item, reason }) =>
    item === ignored && reason === "gitignore"), "installed check must expose the same ignored path reason");
  for (const command of ["repo", "lint"]) {
    const apiResult = await analyze({ command, scope: { mode: "selected", owners: workspaceIds } });
    assertNoProviderErrors(apiResult, `installed API ${command}`);
    const cliResult = run(process.execPath, [cli, command, "--format", "json", "--full"], fixture, [0, 1]);
    const cliReport = JSON.parse(cliResult.stdout);
    for (const [label, result] of [["API", apiResult], ["CLI", cliReport]]) {
      const current = reportOf(result);
      assert.equal(current.workspace.selection.digest, report.workspace.selection.digest,
        `${label} ${command} must observe the same selection generation`);
      assert.ok(current.workspace.excluded.some(({ path: item, reason }) => item === ignored && reason === "gitignore"),
        `${label} ${command} must retain the ignored path reason`);
      assert.ok(!current.diagnostics.some(({ ruleId, location }) => ruleId === "DEPS-003" && location.file === ignored),
        `${label} ${command} must not report a file-level dependency violation for the ignored source`);
    }
  }

  const beforeReviewPath = write(scratch, "gitignore-review-before.json", JSON.stringify(reportOf(legacy)));
  const afterReviewPath = write(scratch, "gitignore-review-after.json", JSON.stringify(report));
  const reviewed = run(process.execPath, [cli, "review", beforeReviewPath, afterReviewPath, "--format", "json", "--full"], fixture, [0, 1]);
  const comparison = JSON.parse(reviewed.stdout);
  assert.equal(comparison.apiVersion, "monoatlas.analysis-comparison/v1",
    "installed review must return the public report comparison");
  assert.equal(comparison.findings.status, "partial",
    "a changed repository selection must prevent review from treating directional findings as comparable");
  assert.ok(comparison.findings.uncertain.resolved > 0, "a finding disappearing because a file was excluded remains uncertain");
  assert.ok(comparison.limitations.some((item) => /selection evidence/i.test(item)),
    "installed review must explain that changed selection makes findings uncertain");

  const inspectResult = run(process.execPath, [cli, "inspect", ignored, "--format", "json", "--full"], fixture, [0, 1]);
  const inspected = JSON.parse(inspectResult.stdout);
  assert.deepEqual(inspected.fileSelection, {
    path: ignored, visible: false, tracked: false, reason: "gitignore",
    rule: { path: path.join(fixture, ".gitignore"), line: rootRuleLine, pattern: "*.generated.ts" },
  }, "installed inspect must expose the exact Git exclusion decision and origin");

  const warmStartedAt = performance.now();
  const warm = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: selectionCacheDirectory,
    execution: { concurrency: 2 } });
  const warmDurationMs = performance.now() - warmStartedAt;
  const warmRssBytes = process.memoryUsage().rss;
  const offStartedAt = performance.now();
  const off = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: null,
    execution: { concurrency: 2 } });
  const offDurationMs = performance.now() - offStartedAt;
  const offRssBytes = process.memoryUsage().rss;
  assertNoProviderErrors(warm, "Git selection warm cache");
  assertNoProviderErrors(off, "Git selection cache off");
  assert.deepEqual(canonicalPayload(warm), canonicalPayload(cold), "Git selection warm and cold reports must match");
  assert.deepEqual(canonicalPayload(off), canonicalPayload(cold), "Git selection cache-off and cold reports must match");
  assert.deepEqual(warm.scope, cold.scope, "warm cache must preserve the workspace scope");
  assert.deepEqual(off.scope, cold.scope, "cache-off must preserve the workspace scope");
  assert.deepEqual(warm.workspace.selection, cold.workspace.selection, "warm cache must preserve selection counts and identity");
  assert.deepEqual(off.workspace.selection, cold.workspace.selection, "cache-off must preserve selection counts and identity");

  const baseTypesPath = path.join(fixture, "packages/base/src/index.ts");
  const originalBaseTypes = fs.readFileSync(baseTypesPath, "utf8");
  const baseProjectPath = path.join(fixture, "packages/base/tsconfig.json");
  const originalBaseProject = fs.readFileSync(baseProjectPath, "utf8");
  const baseProject = JSON.parse(originalBaseProject);
  Object.assign(baseProject.compilerOptions, { rootDir: "src", outDir: "dist" });
  jsonFile(fixture, "packages/base/tsconfig.json", baseProject);
  const ignoredDependency = "packages/base/src/ignored-dependency.generated.ts";
  const emittedDependency = "packages/base/dist/ignored-dependency.generated.js";
  write(fixture, ignoredDependency, 'export const ignoredDependencyValue = "dependency-v1";\n');
  write(fixture, emittedDependency, 'export const ignoredDependencyValue = "dependency-v1";\n');
  write(fixture, "packages/base/src/index.ts",
    `import { ignoredDependencyValue } from "./ignored-dependency.generated.js";\n${originalBaseTypes}\nexport const usesIgnoredDependency = ignoredDependencyValue;\n`);

  const contextDb = path.join(fixture, ".monoatlas/.cache/analysis.sqlite");
  const contextIndexCount = () => {
    const db = new DatabaseSync(contextDb, { readOnly: true });
    try { return db.prepare("SELECT count(*) AS n FROM entries WHERE kind='context-index'").get().n; }
    finally { db.close(); }
  };
  const contextTarget = "packages/base/src/index.ts";
  const contextSummary = (value) => ({
    apiVersion: value.apiVersion, status: value.status, query: value.query,
    declaration: value.declaration, fileSelection: value.fileSelection,
    consumers: value.consumers, relatedModules: value.relatedModules,
    limitations: value.limitations,
  });
  const ignoredTreePath = path.join(fixture, ...ignoredTree.split("/"));
  const heldIgnoredTreePath = path.join(scratch, "large-generated-held");
  fs.renameSync(ignoredTreePath, heldIgnoredTreePath);
  const contextWithoutTreeRssBeforeBytes = process.memoryUsage().rss;
  const contextWithoutTreeColdStartedAt = performance.now();
  const contextWithoutTreeCold = await getAgentContext({ root: fixture, target: contextTarget, symbol: "typedBase" });
  const contextWithoutTreeColdDurationMs = performance.now() - contextWithoutTreeColdStartedAt;
  const contextWithoutTreeWarmStartedAt = performance.now();
  const contextWithoutTreeWarm = await getAgentContext({ root: fixture, target: contextTarget, symbol: "typedBase" });
  const contextWithoutTreeWarmDurationMs = performance.now() - contextWithoutTreeWarmStartedAt;
  const contextWithoutTreeRssAfterBytes = process.memoryUsage().rss;
  fs.renameSync(heldIgnoredTreePath, ignoredTreePath);
  const contextRssBeforeBytes = process.memoryUsage().rss;
  const contextColdStartedAt = performance.now();
  const contextCold = await getAgentContext({ root: fixture, target: contextTarget, symbol: "typedBase" });
  const contextColdDurationMs = performance.now() - contextColdStartedAt;
  const contextColdRssBytes = process.memoryUsage().rss;
  assert.equal(contextCold.apiVersion, "monoatlas.agent-context/v1");
  assert.equal(contextCold.status, "resolved");
  assert.equal(contextCold.declaration?.name, "typedBase");
  assert.deepEqual(contextSummary(contextWithoutTreeWarm), contextSummary(contextWithoutTreeCold),
    "warm context without the ignored tree must preserve its cold semantic result");
  assert.deepEqual(contextSummary(contextCold), contextSummary(contextWithoutTreeWarm),
    "the large ignored tree must not change the selected-file context result");
  const contextIndexEntriesCold = contextIndexCount();
  assert.ok(contextIndexEntriesCold > 0, "cold installed context call must publish a context-index cache entry");
  const contextWarmStartedAt = performance.now();
  const contextWarm = await getAgentContext({ root: fixture, target: contextTarget, symbol: "typedBase" });
  const contextWarmDurationMs = performance.now() - contextWarmStartedAt;
  const contextWarmRssBytes = process.memoryUsage().rss;
  assert.deepEqual(contextSummary(contextWarm), contextSummary(contextCold),
    "warm installed context must preserve the cold semantic result");
  assert.deepEqual(contextSummary(contextWarm), contextSummary(contextWithoutTreeWarm),
    "warm context with the ignored tree must preserve the no-tree semantic result");
  const contextIndexEntriesWarm = contextIndexCount();
  assert.equal(contextIndexEntriesWarm, contextIndexEntriesCold,
    "warm installed context must reuse the existing context-index cache entry");

  const dependencyBefore = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: selectionCacheDirectory });
  assertNoProviderErrors(dependencyBefore, "ignored imported dependency baseline");
  assert.ok(reportOf(dependencyBefore).workspace.excluded.some(({ path: item, reason }) =>
    item === ignoredDependency && reason === "gitignore"),
  "an imported ignored dependency remains excluded as a standalone workspace file");
  const resolvedIgnoredDependencyEdge = (result) => {
    const edges = reportOf(result).graph?.edges ?? result.graph?.edges ?? [];
    return edges.some((edge) => edge.path === contextTarget &&
      edge.specifier === "./ignored-dependency.generated.js" && edge.status === "resolved" &&
      [edge.target, edge.sourceTarget].some((candidate) => typeof candidate === "string" &&
        path.resolve(fixture, candidate) === path.resolve(fixture, ignoredDependency)));
  };
  assert.ok(resolvedIgnoredDependencyEdge(dependencyBefore),
    "the selected importer must retain a resolved graph edge to its ignored dependency");
  write(fixture, ignoredDependency, 'export const ignoredDependencyValue = "dependency-v2";\n');
  const dependencyChanged = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: selectionCacheDirectory });
  const dependencyChangedOff = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: null });
  assertNoProviderErrors(dependencyChanged, "ignored imported dependency update");
  assertNoProviderErrors(dependencyChangedOff, "ignored imported dependency update with cache off");
  assert.notEqual(reportOf(dependencyChanged).evidenceFingerprint, reportOf(dependencyBefore).evidenceFingerprint,
    "changing an ignored dependency that is imported by a selected source must refresh analysis evidence");
  assert.equal(reportOf(dependencyChangedOff).evidenceFingerprint, reportOf(dependencyChanged).evidenceFingerprint,
    "cache-off must observe the same ignored dependency content generation");
  assert.deepEqual(canonicalPayload(dependencyChangedOff), canonicalPayload(dependencyChanged),
    "cached and cache-off results must agree after an ignored dependency changes");
  assert.ok(resolvedIgnoredDependencyEdge(dependencyChanged),
    "updating the ignored dependency must retain the resolved importer edge");
  assert.ok(reportOf(dependencyChanged).workspace.excluded.some(({ path: item, reason }) =>
    item === ignoredDependency && reason === "gitignore"),
  "observing an ignored dependency as an import must not turn it into a standalone selected file");

  // The TS project explicitly includes source files by glob. An ignored file
  // that belongs to that project remains a required compiler input.
  const requiredIgnored = "packages/base/src/required.generated.ts";
  write(fixture, requiredIgnored, "export const requiredGenerated: number = 'type-error';\n");
  const typecheckConfig = structuredClone(enabledConfig);
  typecheckConfig.tooling.tools.typecheck.enabled = true;
  typecheckConfig.tooling.tools.typecheck.projects = packages.map(({ root }) => `${root}/tsconfig.json`);
  jsonFile(fixture, ".monoatlas/config.yaml", typecheckConfig);
  const requiredCheck = await analyze({ command: "typecheck", scope: { mode: "selected", owners: ["base"] } });
  assert.ok(reportOf(requiredCheck).diagnostics.some(({ ruleId, location }) =>
    ruleId === "TYPECHECK-001" && location.file === requiredIgnored),
  "an ignored source required by a TypeScript project must still produce compiler evidence");

  const beforeIndexOnly = reportOf(requiredCheck).workspace.selection.digest;
  run("git", ["rm", "--cached", "--quiet", tracked], fixture);
  const afterIndexOnly = await analyze({ scope: { mode: "selected", owners: workspaceIds }, cacheDirectory: selectionCacheDirectory });
  assert.notEqual(reportOf(afterIndexOnly).workspace.selection.digest, beforeIndexOnly,
    "index-only membership changes must refresh selection identity without changing source bytes");
  assert.ok(reportOf(afterIndexOnly).workspace.excluded.some(({ path: item, reason }) => item === tracked && reason === "gitignore"),
    "a file removed from the index becomes excluded when the same Git rule applies");

  fs.rmSync(path.join(fixture, requiredIgnored));
  fs.rmSync(path.join(fixture, ignoredDependency));
  fs.rmSync(path.join(fixture, emittedDependency));
  fs.rmdirSync(path.join(fixture, "packages/base/dist"));
  write(fixture, "packages/base/tsconfig.json", originalBaseProject);
  write(fixture, "packages/base/src/index.ts", originalBaseTypes);
  jsonFile(fixture, ".monoatlas/config.yaml", initialConfig);
  run("git", ["add", "-f", tracked], fixture);
  record("installed Git path selection exposes false/true, tracked/untracked, nested exceptions, inspect provenance, cache parity, and index-only refresh", {
    tracked, ignored, nestedIgnored, nestedVisible,
    selection: report.workspace.selection.status,
    excludedCount: report.workspace.excluded.length,
    measuredMs: { withoutTree: withoutTreeDurationMs, cold: coldDurationMs, warm: warmDurationMs, cacheOff: offDurationMs },
    processRssBytes: { before: rssBeforeBytes, cold: coldRssBytes, warm: warmRssBytes, cacheOff: offRssBytes },
    scope: { selected: report.scope.selectedWorkspaceIds, omitted: report.scope.omittedWorkspaceIds },
    selectionCounts: report.workspace.selection.counts,
    selectionCountsWithoutTree: reportOf(withoutTree).workspace.selection.counts,
    noTreeWarm: {
      measuredMs: withoutTreeWarmDurationMs,
      cache: reportOf(withoutTreeWarm).performance?.cache,
      selectionCounts: reportOf(withoutTreeWarm).workspace.selection.counts,
    },
    selectionTotals: {
      ruleFiles: report.workspace.selection.ruleFiles.length,
      selectedCandidates: report.workspace.selection.counts.files + report.workspace.selection.counts.directories,
      gitProcesses: report.workspace.selection.counts.gitProcesses,
      visitedDirectories: report.workspace.selection.counts.visitedDirectories,
    },
    cacheRecords: { cold: report.performance?.cache, warm: reportOf(warm).performance?.cache },
    indexPaths: report.workspace.selection.indexPaths,
    ignoredTree: { root: ignoredTree, generatedFiles: 256 },
    context: {
      measuredMs: { cold: contextColdDurationMs, warm: contextWarmDurationMs },
      processRssBytes: { before: contextRssBeforeBytes, cold: contextColdRssBytes, warm: contextWarmRssBytes },
      contextIndexEntries: { cold: contextIndexEntriesCold, warm: contextIndexEntriesWarm },
      withoutTree: {
        measuredMs: { cold: contextWithoutTreeColdDurationMs, warm: contextWithoutTreeWarmDurationMs },
        processRssBytes: { before: contextWithoutTreeRssBeforeBytes, after: contextWithoutTreeRssAfterBytes },
      },
      semanticCounts: { consumers: contextWarm.consumers.length, relatedModules: contextWarm.relatedModules.length },
    },
    ignoredDependency: { path: ignoredDependency, versions: ["dependency-v1", "dependency-v2"], cacheOffParity: true },
  });
}

try {
  const { cli, analyzerEntry } = packAndInstall();
  createWorkspace();
  const { analyzeRepository, getAgentContext } = await import(pathToFileURL(analyzerEntry).href);
  assert.equal(typeof analyzeRepository, "function", "installed analyzer must expose analyzeRepository");
  assert.equal(typeof getAgentContext, "function", "installed analyzer must expose getAgentContext");
  const analyze = (options = {}) => analyzeRepository({ root: fixture, command: "check", ...options });

  // Keep the worker heap (part of the provider identity) fixed while varying capacity.
  const serial = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    execution: { concurrency: 1, memoryBudgetMb: 1024, workerMemoryMb: 1024 } });
  assertNoProviderErrors(serial, "serial baseline");
  assertReportContract(serial, workspaceIds, [], { full: true });
  const parallel = await analyze({ scope: { mode: "selected", owners: workspaceIds },
    execution: { concurrency: 4, memoryBudgetMb: 4096, workerMemoryMb: 1024 } });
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
    config.tooling.rules["TYPE-004"] = { enabled: false, severity: null, options: {}, exceptions: [] };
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
  write(fixture, "packages/base/src/index.ts", "export const typedBase: { readonly id: number } = { id: 1 };\n");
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

  await verifyGitignoreSelection(cli, analyze, getAgentContext);

  const watcher = await verifyWatcher(cli);
  record("installed watcher coalesces burst edits and indexes a follow-up edit during refresh", watcher);
  const ignoredTree = path.join(fixture, "packages/independent/large-generated");
  const heldIgnoredTree = path.join(scratch, "large-generated-watch-held");
  fs.renameSync(ignoredTree, heldIgnoredTree);
  let selectionWatcherWithoutTree;
  try {
    selectionWatcherWithoutTree = await verifySelectionWatcher(cli, "without-tree");
  } finally {
    fs.renameSync(heldIgnoredTree, ignoredTree);
  }
  const selectionWatcherWithTree = await verifySelectionWatcher(cli, "with-tree");
  assert.deepEqual(selectionWatcherWithTree.finalSelection, selectionWatcherWithoutTree.finalSelection,
    "the ignored tree must not change watcher selection outcomes");
  record("installed watcher refreshes nested Git rules and index-only membership changes with and without ignored output", {
    withoutTree: selectionWatcherWithoutTree,
    withTree: selectionWatcherWithTree,
  });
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
