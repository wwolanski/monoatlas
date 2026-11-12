import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { lstat, readFile, readlink, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { testingRuntimeInputs } from "#src/infrastructure/testing/runtime-inputs.js";

const execFileAsync = promisify(execFile);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const IGNORED_TOOL_OUTPUT = /(^|\/)(?:\.git|\.codegraph|node_modules|coverage|dist|test-results|playwright-report)(\/|$)/;
const TOOL_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"]);
const SKIP_DIRECTORIES = new Set([".git", ".codegraph", "node_modules", "coverage", "dist", "test-results", "playwright-report"]);

const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const inside = (root, target) => {
  const relative = path.relative(root, target);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

async function gitFiles(root) {
  const diskFiles = [];
  const visit = async (directory, prefix = "") => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIP_DIRECTORIES.has(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(path.join(directory, entry.name), relative);
      else if (entry.isFile() || entry.isSymbolicLink()) diskFiles.push(relative);
    }
  };
  await visit(root);
  const disk = new Set(diskFiles.filter((file) => !IGNORED_TOOL_OUTPUT.test(file)));
  try {
    const { stdout } = await execFileAsync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, maxBuffer: 32 * 1024 * 1024 });
    const tracked = stdout.split("\0").filter(Boolean).filter((file) => !IGNORED_TOOL_OUTPUT.test(file));
    return [...new Set([...disk, ...tracked])].sort();
  } catch (error) {
    if (error?.code !== 128) throw error;
    return [...disk].sort();
  }
}

async function contentDigest(root, relative) {
  const filename = path.join(root, relative);
  try {
    const stat = await lstat(filename);
    if (stat.isSymbolicLink()) return sha256(`symlink:${await readlink(filename)}`);
    if (!stat.isFile()) return sha256(`non-file:${stat.mode}`);
    return sha256(await readFile(filename));
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

async function pathHasNoSymlinkAncestors(root, target) {
  if (!inside(root, target)) return false;
  let current = root;
  const relative = path.relative(root, target);
  for (const segment of relative ? relative.split(path.sep) : []) {
    current = path.join(current, segment);
    try {
      if ((await lstat(current)).isSymbolicLink()) return false;
    } catch (error) {
      if (error?.code === "ENOENT") return false;
      throw error;
    }
  }
  return true;
}

function repositoryRelative(root, filename) {
  return path.relative(root, filename).split(path.sep).join("/");
}

async function collectCommandPathInputs(root, suite) {
  const files = new Set();
  const addFile = (filename) => files.add(repositoryRelative(root, filename));
  const readDirectory = async (directory, { recursive, skipRootDocs = false } = {}) => {
    const visit = async (current, relative = "") => {
      const entries = (await readdir(current, { withFileTypes: true })).sort((left, right) => compareText(left.name, right.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (!relative && skipRootDocs && new Set(["docs", "backlog"]).has(entry.name)) continue;
        if (entry.isDirectory()) {
          if (recursive && !SKIP_DIRECTORIES.has(entry.name)) await visit(path.join(current, entry.name), relative ? `${relative}/${entry.name}` : entry.name);
        } else if (entry.isFile()) addFile(path.join(current, entry.name));
      }
    };
    await visit(directory);
  };
  const addCandidate = async (rawValue, cwd, { siblingFiles = false } = {}) => {
    if (typeof rawValue !== "string" || !rawValue || rawValue.startsWith("-")) return null;
    const filename = path.resolve(cwd, rawValue);
    if (!inside(root, filename) || !await pathHasNoSymlinkAncestors(root, filename)) return null;
    let stat;
    try { stat = await lstat(filename); }
    catch (error) { if (error?.code === "ENOENT") return null; throw error; }
    if (stat.isSymbolicLink()) return null;
    if (stat.isFile()) {
      addFile(filename);
      if (siblingFiles) {
        const parent = path.dirname(filename);
        await readDirectory(parent, { recursive: parent !== root, skipRootDocs: true });
      }
      return filename;
    }
    if (stat.isDirectory()) {
      const isRepositoryRoot = filename === root;
      await readDirectory(filename, { recursive: true, skipRootDocs: isRepositoryRoot });
      return filename;
    }
    return null;
  };
  const candidateForArgument = (argument) => {
    if (typeof argument !== "string") return null;
    if (argument.startsWith("--project=")) return argument.slice("--project=".length);
    return argument.startsWith("-") ? null : argument;
  };
  const cwdFor = (relative) => path.resolve(root, typeof relative === "string" ? relative : ".");

  const command = suite?.command;
  if (command && typeof command === "object") {
    const cwd = cwdFor(suite.cwd);
    const values = [command.executable, ...(Array.isArray(command.args) ? command.args : [])];
    let entrypointCaptured = false;
    for (const raw of values) {
      const candidate = candidateForArgument(raw);
      if (candidate === null) continue;
      const resolved = await addCandidate(candidate, cwd, { siblingFiles: !entrypointCaptured || /\.csproj$/i.test(candidate) });
      if (resolved && (await lstat(resolved)).isFile()) entrypointCaptured = true;
    }
  }
  for (const step of suite?.prerequisites ?? []) {
    const cwd = cwdFor(step?.cwd);
    let entrypointCaptured = false;
    for (const raw of step?.argv ?? []) {
      const candidate = candidateForArgument(raw);
      if (candidate === null) continue;
      const resolved = await addCandidate(candidate, cwd, { siblingFiles: !entrypointCaptured || /\.csproj$/i.test(candidate) });
      if (resolved && (await lstat(resolved)).isFile()) entrypointCaptured = true;
    }
  }
  return [...files].sort(compareText);
}

/** Fingerprint current source/config/lock/tool inputs, including dirty and untracked non-ignored files. */
export async function fingerprintTestInputs({ root, system, suite, variant, environment = process.env, fingerprintSecretValue }) {
  const absoluteRoot = path.resolve(root);
  const files = await gitFiles(absoluteRoot);
  const scopeRoots = (system?.owners ?? []).flatMap((entry) => entry ? [...(entry.sourceRoots ?? []), entry.testRoot] : [])
    .filter((entry) => typeof entry === "string" && entry);
  const suiteInputs = [suite?.config, ...(suite?.files?.include ?? []), ...(suite?.files?.exclude ?? []),
    ...(suite?.prerequisites ?? []).flatMap((step) => [step.cwd, ...(step.argv ?? [])].filter((entry) => typeof entry === "string" && !entry.startsWith("-") && !entry.includes(" ")))].filter(Boolean);
  const lockfiles = files.filter((file) => TOOL_FILES.has(path.posix.basename(file)) || /(^|\/)(?:vitest|playwright|node-test)[^/]*\.config\.[cm]?[jt]sx?$/.test(file));
  const manifests = files.filter((file) => path.posix.basename(file) === "package.json" || file === ".repoatlas/config.yaml");
  const commandFiles = await collectCommandPathInputs(absoluteRoot, suite);
  const selected = files.filter((file) => scopeRoots.some((scope) => {
    const normalized = path.posix.normalize(scope);
    return normalized === "." || file === normalized || file.startsWith(`${normalized}/`);
  }) ||
    file === ".repoatlas" || file.startsWith(".repoatlas/") || lockfiles.includes(file) || manifests.includes(file) || suiteInputs.includes(file));
  const inputs = [];
  for (const file of [...new Set([...selected, ...commandFiles])].sort(compareText)) inputs.push({ path: file, sha256: await contentDigest(absoluteRoot, file) });
  inputs.push(...await testingRuntimeInputs());
  const runnerPackages = suite?.runner === "vitest" ? ["vitest", ...(suite.coverage?.mode !== "none" ? ["@vitest/coverage-v8"] : [])]
    : suite?.runner === "playwright" ? ["@playwright/test"] : [];
  for (const packageForRunner of runnerPackages) {
    try {
      const require = createRequire(path.join(absoluteRoot, "package.json"));
      const manifest = require.resolve(`${packageForRunner}/package.json`, { paths: [absoluteRoot] });
      inputs.push({ path: `runner-package:${packageForRunner}`, sha256: sha256(await readFile(manifest)) });
    } catch { /* The adapter preflight reports an unavailable installed package. */ }
  }
  const selectedEnvironment = {};
  for (const key of Object.keys(suite?.environmentVariables ?? {}).sort()) {
    const declaration = suite.environmentVariables[key];
    const classification = typeof declaration === "object" && declaration ? declaration.classification : undefined;
    const value = environment[key];
    if (value === undefined) {
      selectedEnvironment[key] = { classification: classification ?? null, present: false };
      continue;
    }
    const secret = classification === "secret" || classification === undefined && /secret|token|password|credential|private.?key/i.test(key);
    if (secret) {
      if (typeof fingerprintSecretValue !== "function") {
        const error = new TypeError(`Cannot fingerprint secret environment variable "${key}" without a private keyed fingerprint provider.`);
        error.code = "SECRET_ENV_FINGERPRINT_UNAVAILABLE";
        throw error;
      }
      selectedEnvironment[key] = { classification: classification ?? "secret", fingerprint: await fingerprintSecretValue(value, absoluteRoot) };
    } else {
      selectedEnvironment[key] = { classification: classification ?? null, sha256: sha256(value) };
    }
  }
  let revision = null;
  try { revision = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: absoluteRoot })).stdout.trim(); } catch { /* Standalone fixture without Git. */ }
  const execution = {
    suite: suite ? { id: suite.id, runner: suite.runner, runnerVersion: suite.runnerVersion, cwd: suite.cwd, config: suite.config,
      files: suite.files, coverage: suite.coverage, retryPolicy: suite.retryPolicy, requiredCapabilities: suite.requiredCapabilities,
      timeoutMs: suite.timeoutMs, environment: suite.environment, variant: variant?.id ?? null,
      project: variant?.project ?? null, platform: variant?.platform ?? null, shards: variant?.shards ?? [], commandSha256: suite.command ? sha256(JSON.stringify(suite.command)) : null,
      participantsSha256: sha256(JSON.stringify(suite.participants ?? [])),
      prerequisites: suite.prerequisites?.map((step) => ({ argvSha256: sha256(JSON.stringify(step.argv)), cwd: step.cwd, timeoutMs: step.timeoutMs })) ?? [] } : null,
    systemSha256: sha256(JSON.stringify(system ?? {})), repository: { worktreeId: sha256(absoluteRoot), revision },
    node: process.version, nodeOptionsSha256: sha256(environment.NODE_OPTIONS ?? ""), platform: process.platform, arch: process.arch, environment: selectedEnvironment,
  };
  const material = JSON.stringify({ files: inputs, execution });
  return { algorithm: "sha256", value: sha256(material), inputs, execution };
}
