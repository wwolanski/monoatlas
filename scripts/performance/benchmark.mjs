import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const profiles = {
  small: { workspaces: 5, sourceFiles: 500, seconds: 30, rssKiB: 1572864 },
  medium: { workspaces: 30, sourceFiles: 5000, seconds: 120, rssKiB: 4194304 },
  large: { workspaces: 100, sourceFiles: 20000, seconds: 45, rssKiB: 8388608 },
};
const requiredStages = ["fingerprint-before", "discovery", "projects", "toolchain", "observe", "evaluate", "tools",
  "clients", "servers", "system", "fingerprint-after", "toolchain-after", "aggregation", "serialize-and-fingerprint",
  "tools:typecheck", "tools:eslint", "tools:packages", "tools:knip"];
const pooledStages = new Set(["tools", "tools:typecheck", "tools:packages", "clients"]);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const time = process.platform === "linux" && fs.existsSync("/usr/bin/time") ? "/usr/bin/time" : null;
let liveReport = null;
let liveReportPath = null;
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
function semanticSummary(result) {
  const statuses = new Set();
  let unknownRecords = 0;
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (!Array.isArray(value) && typeof value.status === "string") statuses.add(value.status);
    if (!Array.isArray(value) && Array.isArray(value.unknown)) unknownRecords += value.unknown.length;
    for (const child of Array.isArray(value) ? value : Object.values(value)) visit(child);
  };
  visit(result);
  return { ok: result.ok ?? null, status: result.status ?? null,
    nestedStatuses: [...statuses].sort(), unknownRecordOccurrences: unknownRecords };
}
function summarizeActualToolchain(toolchain, profile, mode, sample) {
  assert.ok(toolchain && typeof toolchain === "object", `${profile}/${mode}/${sample} actual analysis toolchain is missing`);
  assert.ok(Array.isArray(toolchain.providers), `${profile}/${mode}/${sample} actual toolchain providers are missing`);
  const providers = toolchain.providers.map((provider) => {
    assert.equal(provider.status, "available", `${profile}/${mode}/${sample} ${provider.name} toolchain is unavailable`);
    assert.ok(typeof provider.version === "string" && provider.version.length > 0,
      `${profile}/${mode}/${sample} ${provider.name} toolchain version is missing`);
    assert.ok(typeof provider.contentFingerprint === "string" && provider.contentFingerprint.length > 0,
      `${profile}/${mode}/${sample} ${provider.name} provider artifact fingerprint is missing`);
    const runtime = provider.runtimeDependencies;
    assert.ok(runtime && Array.isArray(runtime.packages),
      `${profile}/${mode}/${sample} ${provider.name} runtime dependency closure is missing`);
    assert.deepEqual(runtime.errors ?? [], [], `${profile}/${mode}/${sample} ${provider.name} runtime closure has errors`);
    const packages = runtime.packages.map(({ name, version, contentFingerprint, files }) => {
      assert.ok(typeof name === "string" && typeof version === "string" && typeof contentFingerprint === "string",
        `${profile}/${mode}/${sample} ${provider.name} has incomplete runtime package identity`);
      assert.ok(Array.isArray(files), `${profile}/${mode}/${sample} ${provider.name}/${name} file inventory is missing`);
      const stableFiles = [...files].sort();
      return { name, version, contentFingerprint, fileCount: stableFiles.length,
        filesFingerprint: sha256(JSON.stringify(stableFiles)) };
    }).sort((left, right) => left.name.localeCompare(right.name) || left.version.localeCompare(right.version) ||
      left.contentFingerprint.localeCompare(right.contentFingerprint));
    return { workspaceId: provider.workspaceId, name: provider.name, project: provider.project ?? null,
      version: provider.version, status: provider.status, contentFingerprint: provider.contentFingerprint,
      runtimeDependencies: { coverage: runtime.coverage, packages, errors: (runtime.errors ?? []).length,
        limitations: [...(runtime.limitations ?? [])].sort() } };
  }).sort((left, right) => left.name.localeCompare(right.name) || left.workspaceId.localeCompare(right.workspaceId) ||
    String(left.project).localeCompare(String(right.project)));
  for (const name of ["typescript", "eslint", "knip"]) {
    assert.ok(providers.some((provider) => provider.name === name),
      `${profile}/${mode}/${sample} actual ${name} provider runtime is missing`);
  }
  return { node: toolchain.node, platform: toolchain.platform, architecture: toolchain.architecture, providers };
}

function validatePerformance(result, expectedProjects, profile, mode, sample) {
  assert.deepEqual(result.errors ?? [], [], `${profile}/${mode}/${sample} has provider execution errors`);
  assert.equal(result.scope?.full, true, `${profile}/${mode}/${sample} did not analyze the full scope`);
  assert.equal(result.freshness?.status, "current", `${profile}/${mode}/${sample} analysis inputs changed during the check`);
  const performance = result.performance;
  assert.equal(performance?.apiVersion, "repoatlas.analysis-performance/v1", "Installed CLI performance evidence API is missing.");
  assert.ok(Array.isArray(performance.stages), "performance stages are missing.");
  const stageNames = new Set(performance.stages.map(({ name }) => name));
  const missing = requiredStages.filter((name) => !stageNames.has(name));
  assert.deepEqual(missing, [], `${profile}/${mode}/${sample} missing required stages`);
  for (const stage of performance.stages) {
    assert.equal(typeof stage.name, "string");
    assert.ok(Number.isFinite(stage.durationMs) && stage.durationMs >= 0,
      `${profile}/${mode}/${sample} invalid ${stage.name} duration`);
    for (const metric of ["cpuUserMicros", "cpuSystemMicros", "maxRssKiB"]) {
      if (metric !== "maxRssKiB" && stage[metric] === null && pooledStages.has(stage.name)) continue;
      assert.ok(Number.isFinite(stage[metric]) && stage[metric] >= 0,
        `${profile}/${mode}/${sample} invalid ${stage.name} ${metric}`);
    }
  }
  for (const field of ["files", "workspaces", "edges", "projects"]) {
    assert.ok(Number.isInteger(performance.counts?.[field]) && performance.counts[field] >= 0,
      `${profile}/${mode}/${sample} missing performance count ${field}`);
  }
  assert.ok(performance.inputFingerprint, "performance input fingerprint is missing.");
  assert.ok(result.evidenceFingerprint, "canonical evidence fingerprint is missing.");

  const records = result.execution?.records;
  assert.ok(Array.isArray(records), "execution records are missing.");
  const providerRecords = Object.fromEntries(["typescript", "eslint", "knip"].map((provider) => [provider,
    records.filter((record) => record.executor?.provider === provider)]));
  for (const provider of Object.keys(providerRecords)) {
    const selected = providerRecords[provider];
    assert.ok(selected.length > 0, `${profile}/${mode}/${sample} has no ${provider} execution records`);
    assert.ok(selected.every(({ status }) => !["failed", "timed-out", "prerequisite-missing", "not-selected", "disabled"].includes(status)),
      `${profile}/${mode}/${sample} ${provider} has incomplete execution records`);
    assert.ok(selected.some(({ status }) => status === "completed"),
      `${profile}/${mode}/${sample} ${provider} has no completed execution record`);
  }
  const typecheckProjects = new Map(providerRecords.typescript
    .filter(({ executor }) => typeof executor.project === "string")
    .map(({ executor, status }) => [executor.project, status]));
  for (const project of expectedProjects) {
    assert.equal(typecheckProjects.get(project), "completed",
      `${profile}/${mode}/${sample} TypeScript project ${project} did not complete`);
  }
  const actualToolchain = summarizeActualToolchain(result.toolchain, profile, mode, sample);
  return { performance, actualToolchain, toolchainFingerprint: sha256(JSON.stringify(actualToolchain)),
    providers: Object.fromEntries(Object.entries(providerRecords).map(([provider, entries]) =>
      [provider, { records: entries.length, completed: entries.filter(({ status }) => status === "completed").length }])) };
}
function options(argv) {
  const result = { profiles: Object.keys(profiles), samples: 3, workers: 2, output: null, baseline: null, verifyRepeat: false, coldOnly: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--profile") result.profiles = [argv[++i]];
    else if (argv[i] === "--profiles") result.profiles = argv[++i].split(",");
    else if (argv[i] === "--samples") result.samples = Number(argv[++i]);
    else if (argv[i] === "--workers") result.workers = Number(argv[++i]);
    else if (argv[i] === "--output") result.output = path.resolve(argv[++i]);
    else if (argv[i] === "--baseline") result.baseline = path.resolve(argv[++i]);
    else if (argv[i] === "--verify-repeat") result.verifyRepeat = true;
    else if (argv[i] === "--cold-only") result.coldOnly = true;
    else throw new Error("Unknown argument: " + argv[i]);
  }
  assert.ok(result.profiles.length && result.profiles.every((name) => profiles[name]), "Unknown profile.");
  assert.ok(Number.isInteger(result.samples) && result.samples > 0, "--samples must be a positive integer.");
  assert.ok(Number.isInteger(result.workers) && result.workers > 0, "--workers must be positive.");
  assert.ok(!result.verifyRepeat || result.workers > 1,
    "--verify-repeat requires --workers greater than 1 so it compares distinct execution modes.");
  assert.ok(result.output, "--output <path> is required.");
  const rel = path.relative(repo, result.output);
  assert.ok(rel.startsWith(".." + path.sep) || path.isAbsolute(rel), "Write report outside the checkout.");
  return result;
}
function run(executable, args, cwd, timeoutMs = 600000, acceptedStatuses = [0], env = {}) {
  const result = spawnSync(executable, args, {
    cwd, encoding: "utf8", maxBuffer: 128 * 1024 * 1024, timeout: timeoutMs,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false", ...env },
  });
  if (result.error) throw result.error;
  assert.ok(acceptedStatuses.includes(result.status), executable + " " + args.join(" ") + " exited " + result.status + "\n" +
    (result.stdout || "").slice(0, 4000) + "\n" + (result.stderr || "").slice(0, 4000));
  return result.stdout || "";
}
function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}
function fingerprintCorpus(root) {
  const files = [];
  const visit = (directory, relative) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      if (["node_modules", "dist", ".git"].includes(item.name)) continue;
      const child = path.posix.join(relative, item.name);
      const absolute = path.join(directory, item.name);
      if (item.isDirectory()) visit(absolute, child);
      else if (item.isFile()) files.push({ path: child, sha256: sha256(fs.readFileSync(absolute)) });
    }
  };
  visit(root, "");
  files.sort((a, b) => a.path.localeCompare(b.path));
  return sha256(JSON.stringify(files));
}
function countSourceFiles(root) {
  let count = 0;
  const visit = (directory, relative) => {
    for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
      if (["node_modules", "dist", ".git"].includes(item.name)) continue;
      const child = path.posix.join(relative, item.name);
      const absolute = path.join(directory, item.name);
      if (item.isDirectory()) visit(absolute, child);
      else if (item.isFile() && sourceName(child)) count += 1;
    }
  };
  visit(root, "");
  return count;
}
const writeJson = (root, relative, value) => write(root, relative, JSON.stringify(value, null, 2) + "\n");
const sourceName = (filename) => /\.(?:[cm]?[jt]sx?)$/i.test(filename);
function generateEntries(project, size) {
  const entries = new Map(project.entries.map((entry) => [entry.path, structuredClone(entry)]));
  const json = (name) => JSON.parse(entries.get(name).content);
  const put = (name, value) => { entries.get(name).content = JSON.stringify(value, null, 2) + "\n"; };
  const baseSources = [...entries.keys()].filter(sourceName).length;
  const config = json(".repoatlas/config.yaml");
  const extraWorkspaces = size.workspaces - Object.keys(config.workspaces).length;
  const sourceRemainder = size.sourceFiles - baseSources;
  assert.ok(extraWorkspaces > 0 && sourceRemainder >= extraWorkspaces, "Profile is smaller than system seed.");
  const rootManifest = json("package.json");
  delete rootManifest.devDependencies["@repoatlas/cli"];
  rootManifest.devDependencies.eslint = JSON.parse(fs.readFileSync(path.join(repo, "node_modules/eslint/package.json"), "utf8")).version;
  rootManifest.devDependencies["@eslint/js"] = JSON.parse(fs.readFileSync(path.join(repo, "node_modules/@eslint/js/package.json"), "utf8")).version;
  put("package.json", rootManifest);
  const knip = json(".repoatlas/knip.json");
  knip.workspaces["packages/*"] = { entry: ["src/index.ts"], project: ["src/**/*.ts"] };
  put(".repoatlas/knip.json", knip);
  config.tooling.tools.eslint.enabled = true;
  config.tooling.tools.typecheck.enabled = true;
  config.tooling.tools.knip.enabled = true;
  config.tooling.tools.knip.config = ".repoatlas/knip.json";
  config.tooling.typescript.manifest.push("apps/client/tests/**/*.{ts,tsx}", "apps/client/vite.config.ts");
  const syntheticProjects = Array.from({ length: extraWorkspaces }, (_, i) =>
    "packages/perf-" + String(i).padStart(3, "0") + "/tsconfig.json");
  config.tooling.typescript.projects.push(...syntheticProjects);
  config.tooling.tools.typecheck.projects.push(...syntheticProjects);
  const template = structuredClone(config.packages.core);
  const payloadFiles = sourceRemainder - extraWorkspaces;
  const perWorkspace = Array.from({ length: extraWorkspaces }, (_, i) =>
    Math.floor(payloadFiles / extraWorkspaces) + (i < payloadFiles % extraWorkspaces ? 1 : 0));
  let generatedSources = extraWorkspaces;
  entries.set("tsconfig.performance.json", { kind: "file", path: "tsconfig.performance.json", content: JSON.stringify({
    files: [], references: syntheticProjects.map((project) => ({ path: project })),
  }, null, 2) + "\n" });
  for (let i = 0; i < extraWorkspaces; i += 1) {
    const id = "perf-" + String(i).padStart(3, "0");
    const dir = "packages/" + id;
    const pkgName = "@benchmark/" + id;
    const moduleCount = perWorkspace[i];
    config.workspaces[id] = { root: dir, manifest: dir + "/package.json" };
    config.testingSystem.owners.push({ owner: `package:${id}`, sourceRoots: ["src"], testRoot: "tests",
      management: "unmanaged", reason: "Synthetic package generated for static analysis measurements." });
    config.packages[id] = {
      ...structuredClone(template), workspaceId: id, name: pkgName, capabilities: ["browser", "node"],
      policy: { ...structuredClone(template.policy), sourceEntrypoints: ["src/index.ts"], allowedDependencies: [] },
      contract: { kind: "pure", distribution: "publishable",
        entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "runtime" } } },
    };
    entries.set(dir + "/package.json", { kind: "file", path: dir + "/package.json", content: JSON.stringify({
      name: pkgName, version: "1.0.0", private: true, type: "module",
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } },
    }, null, 2) + "\n" });
    entries.set(dir + "/tsconfig.json", { kind: "file", path: dir + "/tsconfig.json", content: JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true,
        composite: true, declaration: true, rootDir: "src", outDir: "dist", skipLibCheck: true },
      include: ["src/**/*.ts"],
    }, null, 2) + "\n" });
    for (let j = 0; j < moduleCount; j += 1) {
      const suffix = String(j).padStart(5, "0");
      const previous = j === 0 ? "" : "import { value as previous } from \"./module-" + String(j - 1).padStart(5, "0") + ".js\";\n";
      const filename = dir + "/src/module-" + suffix + ".ts";
      entries.set(filename, { kind: "file", path: filename,
        content: previous + "export const value = " + j + (j === 0 ? "" : " + previous") + ";\n" });
    }
    const index = moduleCount
      ? "export { value } from \"./module-" + String(moduleCount - 1).padStart(5, "0") + ".js\";\n"
      : "export const value = 0;\n";
    entries.set(dir + "/src/index.ts", { kind: "file", path: dir + "/src/index.ts", content: index });
    generatedSources += moduleCount;
  }
  assert.equal(generatedSources, sourceRemainder, "Source allocation mismatch.");
  put(".repoatlas/config.yaml", config);
  const result = [...entries.values()].sort((a, b) => a.path.localeCompare(b.path));
  assert.equal(result.filter((entry) => entry.kind === "file" && sourceName(entry.path)).length, size.sourceFiles);
  return result;
}
async function makeCorpus(profile, scratch, toolsRoot, cliPath, architectureEntry) {
  const size = profiles[profile];
  const root = path.join(scratch, "corpora", profile);
  fs.mkdirSync(root, { recursive: true });
  const architecture = await import(pathToFileURL(architectureEntry).href);
  const design = architecture.createSystemSeedDesign({ http: "proxy", persistence: "memory", integrations: {} });
  const project = architecture.createSystemSeedProject(design);
  const entries = generateEntries(project, size);
  const authoredFingerprint = sha256(JSON.stringify(entries.filter((entry) => entry.kind === "file")
    .map(({ path: name, content }) => ({ path: name, sha256: sha256(content) }))));
  for (const entry of entries) if (entry.kind === "file") write(root, entry.path, entry.content);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const installManifest = structuredClone(manifest);
  delete installManifest.devDependencies["@repoatlas/analyzer"];
  delete installManifest.devDependencies["@repoatlas/cli"];
  writeJson(root, "package.json", installManifest);
  run(npm, ["install", "--no-audit", "--no-fund"], root, 900000);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    path.join(toolsRoot, "analyzer.tgz"), path.join(toolsRoot, "cli.tgz")], root, 600000);
  writeJson(root, "package.json", manifest);
  run(npm, ["run", "build"], root, 900000);
  run(process.execPath, [path.join(root, "node_modules/@typescript/native/bin/tsc"), "-b", "tsconfig.performance.json"], root, 900000);
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8"));
  const dependencyVersionsFingerprint = sha256(JSON.stringify(Object.entries(lock.packages ?? {})
    .filter(([name, entry]) => name && typeof entry.version === "string")
    .map(([name, entry]) => [name, entry.version]).sort(([left], [right]) => left.localeCompare(right))));
  return {
    root, cliPath,
    sourceFiles: countSourceFiles(root),
    workspaces: Object.keys(JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).workspaces).length,
    expectedProjects: JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).tooling.tools.typecheck.projects,
    fingerprint: fingerprintCorpus(root),
    authoredFingerprint, dependencyVersionsFingerprint,
    artifactSha256: Object.fromEntries(["analyzer", "cli"].map((name) => [name, sha256(fs.readFileSync(path.join(toolsRoot, name + ".tgz")))])),
    lockSha256: sha256(fs.readFileSync(path.join(root, "package-lock.json"))),
    corpusInstalledVersions: {
      node: process.version, npm: run(npm, ["--version"], root).trim(),
      analyzer: JSON.parse(fs.readFileSync(path.join(root, "node_modules/@repoatlas/analyzer/package.json"), "utf8")).version,
      cli: JSON.parse(fs.readFileSync(path.join(root, "node_modules/@repoatlas/cli/package.json"), "utf8")).version,
      eslint: lock.packages["node_modules/eslint"]?.version ?? null,
      typescript: lock.packages["node_modules/@typescript/native"]?.version ?? null,
      knip: lock.packages["node_modules/knip"]?.version ?? null,
    },
  };
}
function stageSummary(samples) {
  const names = [...new Set(samples.flatMap((sample) => sample.stages.map((stage) => stage.name)))].sort();
  return Object.fromEntries(names.map((name) => {
    const stages = samples.flatMap((sample) => sample.stages.filter((stage) => stage.name === name));
    return [name, {
      durationMsMedian: median(stages.map((stage) => stage.durationMs)),
      cpuUserMicrosMedian: stages.every((stage) => Number.isFinite(stage.cpuUserMicros)) ? median(stages.map((stage) => stage.cpuUserMicros)) : null,
      cpuSystemMicrosMedian: stages.every((stage) => Number.isFinite(stage.cpuSystemMicros)) ? median(stages.map((stage) => stage.cpuSystemMicros)) : null,
      maxRssKiBMax: stages.every((stage) => Number.isFinite(stage.maxRssKiB)) ? Math.max(...stages.map((stage) => stage.maxRssKiB)) : null,
    }];
  }));
}
async function main() {
  const opts = options(process.argv.slice(2));
  const conditions = opts.coldOnly ? ["process-cold"] : ["process-cold", "cache-warm"];
  liveReportPath = opts.output;
  assert.ok(time, "R10 performance requires Linux GNU /usr/bin/time.");
  assert.ok(!fs.existsSync(opts.output) || fs.statSync(opts.output).size === 0, "Output path already exists.");
  fs.mkdirSync(path.dirname(opts.output), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-r10-perf-"));
  const toolsRoot = path.join(scratch, "tools");
  fs.mkdirSync(toolsRoot);
  writeJson(toolsRoot, "package.json", { private: true, type: "module" });
  for (const name of ["analyzer", "cli"]) {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", toolsRoot], path.join(repo, "packages", name)))[0];
    const source = path.join(toolsRoot, packed.filename);
    const target = path.join(toolsRoot, name + ".tgz");
    fs.renameSync(source, target);
  }
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock", "analyzer.tgz", "cli.tgz"], toolsRoot, 600000);
  const require = createRequire(path.join(toolsRoot, "package.json"));
  const cliPath = path.join(toolsRoot, "node_modules/@repoatlas/cli/bin/repoatlas.js");
  const architectureEntry = require.resolve("@repoatlas/analyzer/architecture");
  const report = {
    apiVersion: "repoatlas.r10-performance/v1",
    runStatus: "in-progress",
    reference: {
      platform: process.platform, architecture: process.arch, osRelease: os.release(),
      cpuModel: os.cpus()[0]?.model ?? null, cpuCount: os.cpus().length, node: process.version,
      npm: run(npm, ["--version"], repo).trim(),
      memoryMetric: "GNU time %M maximum reported RSS for command and waited children; not aggregate process-tree memory.",
    },
    runner: { samplesPerCondition: opts.samples, conditions, verifyRepeat: opts.verifyRepeat,
      comparisonModes: opts.verifyRepeat ? ["serial-reference-workers-1", "pooled-candidate"] : ["pooled-candidate"], workers: opts.workers,
      memoryBudgetMbByProfile: { small: 2048, medium: 4096, large: 8192 },
      workerMemoryMbByProfile: { small: 1024, medium: 2048, large: 4096 }, regressionLimitPercent: 20 },
    artifacts: Object.fromEntries(["analyzer", "cli"].map((name) => [name, sha256(fs.readFileSync(path.join(toolsRoot, name + ".tgz")))])),
    profiles: {}, comparison: { status: opts.verifyRepeat ? "in-progress" : "not-run", profiles: {} },
    acceptedBaselineComparison: { status: opts.baseline ? "in-progress" : "not-run", profiles: {} },
    performanceEvidence: false, correctnessEvidence: { status: "incomplete", details: "Performance measurements do not establish a clean semantic result." },
    limitations: [
      "Generated v2 corpus has client, server, contracts, and pure packages; results bound the workload and do not prove every rule or repository.",
      "ESLint, TypeScript, and Knip use genuine installed, lock-pinned prerequisites; their results cover only recognized facts and generated source shapes.",
      "Generated system starter currently produces known diagnostics in the full-system scope. Each run requires no execution errors and stable diagnostic fingerprints; a zero-diagnostic report is not claimed.",
      "Semantic evidence records the report status and unknown findings. A successful process exit or empty errors array does not imply every requested rule executed.",
      "Process-cold uses a fresh CLI and empty external syntax and TypeScript caches; host page cache is not flushed. Cache-warm reuses those caches across fresh CLI processes.",
      "With --verify-repeat, the serial-reference and pooled-candidate series use the same installed analyzer/CLI artifacts, authored corpus, dependency lock, and toolchain in one invocation; this is a controlled execution-mode comparison, not a clean semantic pass.",
      "Only report.performance stage timings are used; absent instrumentation is never inferred from wall time.",
    ],
  };
  liveReport = report;
  fs.writeFileSync(opts.output, JSON.stringify(report, null, 2) + "\n");
  for (const profile of opts.profiles) {
    const corpus = await makeCorpus(profile, scratch, toolsRoot, cliPath, architectureEntry);
    const target = profiles[profile];
    const memoryBudgetMb = profile === "large" ? 8192 : profile === "medium" ? 4096 : 2048;
    const workerMemoryMb = profile === "large" ? 4096 : profile === "medium" ? 2048 : 1024;
    assert.equal(corpus.workspaces, target.workspaces);
    assert.equal(corpus.sourceFiles, target.sourceFiles);
    const samples = [];
    const modes = opts.verifyRepeat
      ? [{ id: "serial-reference-workers-1", workers: 1 }, { id: "pooled-candidate", workers: opts.workers }]
      : [{ id: "pooled-candidate", workers: opts.workers }];
    const samplesByMode = Object.fromEntries(modes.map(({ id }) => [id, []]));
    report.profiles[profile] = { target, configuredWorkspaces: corpus.workspaces, sourceFiles: corpus.sourceFiles,
      authoredFingerprint: corpus.authoredFingerprint, dependencyVersionsFingerprint: corpus.dependencyVersionsFingerprint,
      corpusFingerprint: corpus.fingerprint, packageLockSha256: corpus.lockSha256,
      corpusInstalledVersions: corpus.corpusInstalledVersions,
      artifactSha256: corpus.artifactSha256, expectedProjects: corpus.expectedProjects,
      memoryBudgetMb, workerMemoryMb, samples };
    fs.writeFileSync(opts.output, JSON.stringify(report, null, 2) + "\n");
    for (const mode of modes) {
      const cache = path.join(scratch, "cache", profile, mode.id);
      for (const condition of conditions) {
        if (condition === "cache-warm") fs.mkdirSync(cache, { recursive: true });
        for (let sample = 1; sample <= opts.samples; sample += 1) {
          assert.equal(fingerprintCorpus(corpus.root), corpus.fingerprint,
            profile + " corpus source changed before " + mode.id + " sample " + sample);
          if (condition === "process-cold") fs.rmSync(cache, { recursive: true, force: true });
          const timeFile = path.join(scratch, profile + "-" + mode.id + "-" + condition + "-" + sample + ".time");
          const command = [process.execPath, corpus.cliPath, "check", "--format", "json", "--full",
            "--workers", String(mode.workers), "--memory-budget", String(memoryBudgetMb), "--worker-memory", String(workerMemoryMb), "--timeout", "600000",
            "--analysis-cache", path.join(cache, "syntax")];
          const output = run(time, ["-f", "%e %U %S %M", "-o", timeFile, "--", ...command], corpus.root, 660000, [0, 1],
            { REPOATLAS_TYPECHECK_CACHE: path.join(cache, "typecheck") });
          assert.equal(fingerprintCorpus(corpus.root), corpus.fingerprint,
            profile + " corpus source changed during " + mode.id + " sample " + sample);
          const result = JSON.parse(output);
          const validated = validatePerformance(result, corpus.expectedProjects, profile, mode.id, sample);
          const performance = validated.performance;
          const measuredLine = fs.readFileSync(timeFile, "utf8").split(/\r?\n/).find((line) => /^[\d.]+ [\d.]+ [\d.]+ \d+$/.test(line));
          const measured = measuredLine?.match(/^([\d.]+) ([\d.]+) ([\d.]+) (\d+)$/);
          assert.ok(measured, "GNU time output is malformed.");
          const record = {
            mode: mode.id, workers: mode.workers, condition, sample,
            wallSeconds: Number(measured[1]), cpuUserSeconds: Number(measured[2]),
            cpuSystemSeconds: Number(measured[3]), maxRssKiB: Number(measured[4]), reportBytes: Buffer.byteLength(output),
            inputFingerprint: performance.inputFingerprint, toolchainFingerprint: validated.toolchainFingerprint, counts: performance.counts,
            semantic: semanticSummary(result), providerExecution: validated.providers,
            diagnosticCount: (result.diagnostics ?? []).length,
            diagnosticsFingerprint: sha256(JSON.stringify(result.diagnostics ?? [])),
            evidenceFingerprint: result.evidenceFingerprint,
            stages: performance.stages.map(({ name, durationMs, cpuUserMicros, cpuSystemMicros, maxRssKiB }) =>
              ({ name, durationMs, cpuUserMicros, cpuSystemMicros, maxRssKiB })),
          };
          if (!report.profiles[profile].semanticEvidence) {
            report.profiles[profile].semanticEvidence = {
              status: result.status ?? null, ok: result.ok ?? null, summary: result.summary ?? null,
              diagnostics: result.diagnostics ?? [], unknown: result.unknown ?? [],
            };
          }
          const profileEvidence = report.profiles[profile];
          if (profileEvidence.actualToolchainFingerprint === undefined) {
            profileEvidence.actualToolchain = validated.actualToolchain;
            profileEvidence.actualToolchainFingerprint = validated.toolchainFingerprint;
          } else {
            assert.equal(validated.toolchainFingerprint, profileEvidence.actualToolchainFingerprint,
              `${profile} actual provider toolchain changed across samples`);
          }
          samples.push(record);
          samplesByMode[mode.id].push(record);
          fs.writeFileSync(opts.output, JSON.stringify(report, null, 2) + "\n");
        }
      }
    }
    const diagnosticFingerprints = new Set(samples.map((sample) => sample.diagnosticsFingerprint));
    assert.equal(diagnosticFingerprints.size, 1, profile + " diagnostics changed across repeated runs or execution modes");
    assert.equal(new Set(samples.map((sample) => sample.inputFingerprint)).size, 1,
      profile + " input fingerprint changed across repeated runs");
    assert.equal(new Set(samples.map((sample) => sample.evidenceFingerprint)).size, 1,
      profile + " canonical evidence fingerprint changed across repeats or execution modes");
    assert.equal(new Set(samples.map((sample) => sample.toolchainFingerprint)).size, 1,
      profile + " actual provider toolchain changed across all repeated samples");
    assert.equal(samples[0].toolchainFingerprint, report.profiles[profile].actualToolchainFingerprint,
      profile + " recorded provider toolchain fingerprint differs from sample evidence");
    const summarizeMode = (modeSamples) => {
      const measurements = {};
      for (const condition of conditions) {
        const group = modeSamples.filter((sample) => sample.condition === condition);
        measurements[condition] = {
          wallSecondsMedian: median(group.map((sample) => sample.wallSeconds)),
          wallSecondsRange: [Math.min(...group.map((sample) => sample.wallSeconds)), Math.max(...group.map((sample) => sample.wallSeconds))],
          cpuUserSecondsMedian: median(group.map((sample) => sample.cpuUserSeconds)),
          cpuSystemSecondsMedian: median(group.map((sample) => sample.cpuSystemSeconds)),
          maxRssKiBMax: Math.max(...group.map((sample) => sample.maxRssKiB)),
          reportBytesMedian: median(group.map((sample) => sample.reportBytes)),
          stages: stageSummary(group),
        };
      }
      return measurements;
    };
    const pooledConditions = summarizeMode(samplesByMode["pooled-candidate"]);
    let serialConditions = null;
    if (opts.verifyRepeat) {
      serialConditions = summarizeMode(samplesByMode["serial-reference-workers-1"]);
    }
    const passed = pooledConditions["process-cold"].wallSecondsMedian <= target.seconds && pooledConditions["process-cold"].maxRssKiBMax <= target.rssKiB;
    const serialCold = serialConditions?.["process-cold"].wallSecondsMedian ?? null;
    const pooledCold = pooledConditions["process-cold"].wallSecondsMedian;
    const regressionPercent = serialCold === null ? null : (pooledCold - serialCold) / serialCold * 100;
    const replayPassed = regressionPercent !== null && regressionPercent <= 20;
    report.comparison.profiles[profile] = opts.verifyRepeat
      ? { baseline: "serial-reference-workers-1", current: "pooled-candidate", baselineMedianWallSeconds: serialCold,
        currentMedianWallSeconds: pooledCold, regressionPercent, limitPercent: 20, status: replayPassed ? "passed" : "failed" }
      : { status: "not-run" };
    report.profiles[profile] = {
      target, configuredWorkspaces: corpus.workspaces, sourceFiles: corpus.sourceFiles,
      authoredFingerprint: corpus.authoredFingerprint, dependencyVersionsFingerprint: corpus.dependencyVersionsFingerprint,
      corpusFingerprint: corpus.fingerprint, packageLockSha256: corpus.lockSha256,
      corpusInstalledVersions: corpus.corpusInstalledVersions,
      actualToolchain: report.profiles[profile].actualToolchain,
      actualToolchainFingerprint: report.profiles[profile].actualToolchainFingerprint,
      artifactSha256: corpus.artifactSha256, expectedProjects: corpus.expectedProjects, counts: samples[0].counts,
      inputFingerprint: samples[0].inputFingerprint, memoryBudgetMb, workerMemoryMb, conditions: pooledConditions,
      serialReferenceConditions: serialConditions, semanticEvidence: report.profiles[profile].semanticEvidence, samples,
      absoluteBudget: { status: passed ? "passed" : "failed",
        wallSecondsPassed: pooledConditions["process-cold"].wallSecondsMedian <= target.seconds,
        maxRssPassed: pooledConditions["process-cold"].maxRssKiBMax <= target.rssKiB },
    };
    fs.writeFileSync(opts.output, JSON.stringify(report, null, 2) + "\n");
  }
  if (opts.baseline) {
    const baselineText = fs.readFileSync(opts.baseline, "utf8");
    const baseline = JSON.parse(baselineText);
    report.acceptedBaselineComparison.baselineSha256 = sha256(baselineText);
    report.comparison.baselineSha256 = sha256(baselineText);
    assert.equal(baseline.apiVersion, report.apiVersion);
    assert.deepEqual(
      { platform: baseline.reference.platform, architecture: baseline.reference.architecture, node: baseline.reference.node, npm: baseline.reference.npm },
      { platform: report.reference.platform, architecture: report.reference.architecture, node: report.reference.node, npm: report.reference.npm },
      "Baseline runtime differs.",
    );
    for (const [profile, current] of Object.entries(report.profiles)) {
      const previous = baseline.profiles?.[profile];
      assert.ok(previous, "Baseline is missing " + profile);
      assert.equal(previous.authoredFingerprint, current.authoredFingerprint, "Authored corpus differs for " + profile);
      assert.equal(previous.dependencyVersionsFingerprint, current.dependencyVersionsFingerprint, "Locked dependency versions differ for " + profile);
      assert.deepEqual(previous.corpusInstalledVersions, current.corpusInstalledVersions,
        "Generated corpus installed versions differ for " + profile);
      assert.ok(typeof previous.actualToolchainFingerprint === "string" &&
        typeof current.actualToolchainFingerprint === "string", "Baseline/current actual provider toolchain evidence is missing for " + profile);
      assert.equal(previous.actualToolchainFingerprint, current.actualToolchainFingerprint,
        "Actual third-party provider runtime closure differs for " + profile);
      const before = previous.conditions["process-cold"].wallSecondsMedian;
      const after = current.conditions["process-cold"].wallSecondsMedian;
      assert.ok(Number.isFinite(before) && before > 0 && Number.isFinite(after) && after > 0,
        "Baseline/current wall-time medians must be positive for " + profile);
      const regressionPercent = (after - before) / before * 100;
      report.acceptedBaselineComparison.profiles[profile] = { baselineMedianWallSeconds: before,
        currentMedianWallSeconds: after, baselineArtifactSha256: previous.artifactSha256,
        currentArtifactSha256: current.artifactSha256,
        baselineActualToolchainFingerprint: previous.actualToolchainFingerprint,
        currentActualToolchainFingerprint: current.actualToolchainFingerprint,
        regressionPercent, limitPercent: 20 };
      assert.ok(regressionPercent <= 20, profile + " median regression exceeds 20%: " + regressionPercent);
    }
    report.acceptedBaselineComparison.status = "passed";
  }
  if (opts.verifyRepeat) report.comparison.status = Object.values(report.comparison.profiles).every(({ status }) => status === "passed") ? "passed" : "failed";
  const fullProfileSet = JSON.stringify([...opts.profiles].sort()) === JSON.stringify(Object.keys(profiles).sort());
  const completeSamples = fullProfileSet && opts.samples === 3 && Object.keys(profiles).every((profile) => {
    const samples = report.profiles[profile]?.samples ?? [];
    const expectedModes = ["serial-reference-workers-1", "pooled-candidate"];
    return samples.length === expectedModes.length * 2 * opts.samples && expectedModes.every((mode) =>
      ["process-cold", "cache-warm"].every((condition) => {
        const group = samples.filter((sample) => sample.mode === mode && sample.condition === condition);
        return group.length === opts.samples && group.map(({ sample }) => sample).sort((a, b) => a - b)
          .every((sample, index) => sample === index + 1);
      }));
  });
  const evidenceLimitations = [];
  if (!opts.verifyRepeat) evidenceLimitations.push("Repeat comparison was not requested.");
  if (opts.workers <= 1) evidenceLimitations.push("The pooled candidate did not use more than one worker.");
  if (!fullProfileSet) evidenceLimitations.push("The complete small, medium, and large profile set was not measured.");
  if (!completeSamples) evidenceLimitations.push("The full set of three samples per mode and condition is incomplete.");
  if (!Object.values(report.profiles).every((entry) => entry.absoluteBudget.status === "passed")) {
    evidenceLimitations.push("One or more measured profiles exceeded an absolute performance budget.");
  }
  if (report.comparison.status !== "passed") evidenceLimitations.push("The serial-to-pooled regression comparison did not pass.");
  report.performanceEvidence = evidenceLimitations.length === 0;
  report.performanceEvidenceStatus = {
    status: report.performanceEvidence ? "complete" : "incomplete",
    reasons: evidenceLimitations,
  };
  report.runStatus = "completed";
  fs.writeFileSync(opts.output, JSON.stringify(report, null, 2) + "\n");
  process.stdout.write("R10 performance report: " + opts.output + "; performance evidence " + (report.performanceEvidence ? "complete" : "incomplete") + "\n");
  if (Object.values(report.profiles).some((entry) => entry.absoluteBudget.status !== "passed")) process.exitCode = 1;
  if (opts.verifyRepeat && report.comparison.status !== "passed") process.exitCode = 1;
  if (opts.baseline && report.acceptedBaselineComparison.status !== "passed") process.exitCode = 1;
  fs.rmSync(scratch, { recursive: true, force: true });
}
main().catch((error) => {
  if (liveReport) {
    liveReport.runStatus = "failed";
    liveReport.failure = (error.stack || String(error)).slice(0, 8000);
  }
  if (liveReport && liveReportPath) fs.writeFileSync(liveReportPath, JSON.stringify(liveReport, null, 2) + "\n");
  process.stderr.write((error.stack || error) + "\n");
  process.exitCode = 1;
});
