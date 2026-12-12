import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readlink, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

import { testingRuntimeInputs } from "#src/features/testing/infrastructure/adapters/out/runner/runtime-inputs.js";

const execFileAsync = promisify(execFile);
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const IGNORED_TOOL_OUTPUT = /(^|\/)(?:\.git|\.codegraph|node_modules|coverage|dist|test-results|playwright-report)(\/|$)/;
const TOOL_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"]);
const SKIP_DIRECTORIES = new Set([".git", ".codegraph", "node_modules", "coverage", "dist", "test-results", "playwright-report"]);
const STREAM_DIGEST_THRESHOLD = 1024 * 1024;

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

async function contentDigest(root, relative, statistics) {
  const filename = path.join(root, relative);
  try {
    const stat = await lstat(filename);
    if (stat.isSymbolicLink()) return sha256(`symlink:${await readlink(filename)}`);
    if (!stat.isFile()) return sha256(`non-file:${stat.mode}`);
    if (stat.size >= STREAM_DIGEST_THRESHOLD) {
      const hash = createHash("sha256");
      let bytes = 0;
      for await (const chunk of createReadStream(filename, { highWaterMark: 256 * 1024 })) {
        hash.update(chunk);
        bytes += chunk.byteLength;
      }
      statistics.repositoryFilesRead += 1;
      statistics.repositoryBytesRead += bytes;
      return hash.digest("hex");
    }
    const contents = await readFile(filename);
    statistics.repositoryFilesRead += 1;
    statistics.repositoryBytesRead += contents.byteLength;
    return sha256(contents);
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

// A checkpoint owns every cached promise. No metadata-based or process-global content cache.
async function mapInputs(files, digest) {
  const inputs = new Array(files.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, async () => {
    while (cursor < files.length) {
      const index = cursor++;
      inputs[index] = { path: files[index], sha256: await digest(files[index]) };
    }
  }));
  return inputs;
}

function suitePathInputs(suite) {
  return [suite?.config, ...(suite?.files?.include ?? []), ...(suite?.files?.exclude ?? []),
    ...(suite?.prerequisites ?? []).flatMap((step) => [step.cwd, ...(step.argv ?? [])]
      .filter((entry) => typeof entry === "string" && !entry.startsWith("-") && !entry.includes(" ")))].filter(Boolean);
}

async function selectedEnvironmentInputs(suite, environment, root, fingerprintSecretValue) {
  const selected = {};
  for (const key of Object.keys(suite?.environmentVariables ?? {}).sort()) {
    const declaration = suite.environmentVariables[key];
    const classification = typeof declaration === "object" && declaration ? declaration.classification : undefined;
    const value = environment[key];
    if (value === undefined) {
      selected[key] = { classification: classification ?? null, present: false };
      continue;
    }
    const secret = classification === "secret" || classification === undefined && /secret|token|password|credential|private.?key/i.test(key);
    if (secret) {
      if (typeof fingerprintSecretValue !== "function") {
        const error = new TypeError(`Cannot fingerprint secret environment variable "${key}" without a private keyed fingerprint provider.`);
        error.code = "SECRET_ENV_FINGERPRINT_UNAVAILABLE";
        throw error;
      }
      selected[key] = { classification: classification ?? "secret", fingerprint: await fingerprintSecretValue(value, root) };
    } else {
      selected[key] = { classification: classification ?? null, sha256: sha256(value) };
    }
  }
  return selected;
}

/**
 * Share reads only inside an explicit, stable checkpoint. Start a fresh checkpoint after
 * every prerequisite, discovery or runner process; neither mtime nor Git status is proof
 * that content stayed unchanged. Starting a checkpoint retires the previous generation.
 */
export function createTestInputFingerprintSession({ root, system, environment = process.env, fingerprintSecretValue, onMeasurement }) {
  const absoluteRoot = path.resolve(root);
  let generation = 0;
  return {
    async checkpoint() {
      const currentGeneration = ++generation;
      const assertCurrent = () => {
        if (currentGeneration !== generation) throw Object.assign(new Error("Test input fingerprint checkpoint has been retired."),
          { code: "TEST_FINGERPRINT_CHECKPOINT_RETIRED" });
      };
      const currentSystem = structuredClone(system);
      const currentEnvironment = { ...environment };
      const statistics = { enumerations: 1, repositoryFilesRead: 0, repositoryBytesRead: 0, contentRequests: 0, contentCacheHits: 0,
        commandCollections: 0, runtimeCollections: 1, runtimeInputFiles: 0, runnerManifestFilesRead: 0, runnerManifestBytesRead: 0, fingerprints: 0, generationIdentities: 0 };
      const measure = (phase) => onMeasurement?.({ phase, generation: currentGeneration, ...statistics });
      const contents = new Map();
      const digest = (file) => {
        assertCurrent();
        statistics.contentRequests += 1;
        if (contents.has(file)) statistics.contentCacheHits += 1;
        else contents.set(file, contentDigest(absoluteRoot, file, statistics));
        return contents.get(file);
      };
      const files = await gitFiles(absoluteRoot);
      const scopeRoots = (currentSystem?.owners ?? []).flatMap((entry) => entry ? [...(entry.sourceRoots ?? []), entry.testRoot] : [])
        .filter((entry) => typeof entry === "string" && entry).map((entry) => path.posix.normalize(entry));
      const commonFiles = files.filter((file) => scopeRoots.some((scope) =>
        scope === "." || file === scope || file.startsWith(`${scope}/`)) ||
        file === ".monoatlas" || file.startsWith(".monoatlas/") || TOOL_FILES.has(path.posix.basename(file)) ||
        /(^|\/)(?:vitest|playwright|node-test)[^/]*\.config\.[cm]?[jt]sx?$/.test(file) || path.posix.basename(file) === "package.json");
      await mapInputs(commonFiles, digest);
      const runtimeInputs = await testingRuntimeInputs();
      statistics.runtimeInputFiles = runtimeInputs.length;
      let revision = null;
      try { revision = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: absoluteRoot })).stdout.trim(); } catch { /* Standalone fixture without Git. */ }
      assertCurrent();
      const systemSha256 = sha256(JSON.stringify(currentSystem ?? {}));
      const worktreeId = sha256(absoluteRoot);
      const commands = new Map();
      const runnerManifests = new Map();
      const runnerManifest = (packageForRunner) => {
        if (!runnerManifests.has(packageForRunner)) runnerManifests.set(packageForRunner, (async () => {
          try {
            const require = createRequire(path.join(absoluteRoot, "package.json"));
            const manifest = require.resolve(`${packageForRunner}/package.json`, { paths: [absoluteRoot] });
            const bytes = await readFile(manifest);
            statistics.runnerManifestFilesRead += 1;
            statistics.runnerManifestBytesRead += bytes.byteLength;
            return { path: `runner-package:${packageForRunner}`, sha256: sha256(bytes) };
          } catch { return null; /* The adapter preflight reports an unavailable installed package. */ }
        })());
        return runnerManifests.get(packageForRunner);
      };
      const fileSet = new Set(files);
      const buildOverlay = async ({ suite, variant, environment: requestEnvironment = currentEnvironment }) => {
        assertCurrent();
        const commandKey = JSON.stringify([suite?.cwd, suite?.command, suite?.prerequisites]);
        if (!commands.has(commandKey)) {
          statistics.commandCollections += 1;
          commands.set(commandKey, collectCommandPathInputs(absoluteRoot, suite));
        }
        const commandFiles = await commands.get(commandKey);
        const extraFiles = [...new Set([...suitePathInputs(suite).filter((file) => fileSet.has(file)), ...commandFiles])];
        const manifests = [];
        const runnerPackages = suite?.runner === "vitest" ? ["vitest", ...(suite.coverage?.mode !== "none" ? ["@vitest/coverage-v8"] : [])]
          : suite?.runner === "playwright" ? ["@playwright/test"] : [];
        for (const packageForRunner of runnerPackages) {
          const manifest = await runnerManifest(packageForRunner);
          if (manifest) manifests.push(manifest);
        }
        const selectedEnvironment = await selectedEnvironmentInputs(suite, requestEnvironment, absoluteRoot, fingerprintSecretValue);
        const execution = {
          suite: suite ? { id: suite.id, runner: suite.runner, runnerVersion: suite.runnerVersion, cwd: suite.cwd, config: suite.config,
            files: suite.files, coverage: suite.coverage, retryPolicy: suite.retryPolicy, requiredCapabilities: suite.requiredCapabilities,
            timeoutMs: suite.timeoutMs, environment: suite.environment, variant: variant?.id ?? null,
            project: variant?.project ?? null, platform: variant?.platform ?? null, shards: variant?.shards ?? [], commandSha256: suite.command ? sha256(JSON.stringify(suite.command)) : null,
            participantsSha256: sha256(JSON.stringify(suite.participants ?? [])),
            prerequisites: suite.prerequisites?.map((step) => ({ argvSha256: sha256(JSON.stringify(step.argv)), cwd: step.cwd, timeoutMs: step.timeoutMs })) ?? [] } : null,
          systemSha256, repository: { worktreeId, revision },
          node: process.version, nodeOptionsSha256: sha256(requestEnvironment.NODE_OPTIONS ?? ""), platform: process.platform, arch: process.arch, environment: selectedEnvironment,
        };
        return { extraFiles, manifests, execution };
      };
      const fingerprint = async (request) => {
        const { extraFiles, manifests, execution } = await buildOverlay(request);
        const selected = new Set([...commonFiles, ...extraFiles]);
        const inputs = await mapInputs([...selected].sort(compareText), digest);
        inputs.push(...runtimeInputs.map((input) => ({ ...input })), ...manifests.map((input) => ({ ...input })));
        const material = JSON.stringify({ files: inputs, execution });
        assertCurrent();
        statistics.fingerprints += 1;
        measure("fingerprint");
        return { algorithm: "sha256", value: sha256(material), inputs, execution };
      };
      // This identity protects all requested dependencies while serializing the shared
      // manifest once. It is an internal generation identity, not persisted suite evidence.
      const fingerprintGeneration = async (requests) => {
        assertCurrent();
        const selected = new Set(commonFiles);
        const manifests = new Map();
        const executions = [];
        for (const request of requests) {
          const overlay = await buildOverlay(request);
          for (const file of overlay.extraFiles) selected.add(file);
          for (const manifest of overlay.manifests) manifests.set(manifest.path, manifest);
          executions.push(overlay.execution);
        }
        const inputs = await mapInputs([...selected].sort(compareText), digest);
        inputs.push(...runtimeInputs, ...[...manifests.values()].sort((left, right) => compareText(left.path, right.path)));
        const value = sha256(JSON.stringify({ files: inputs, executions }));
        assertCurrent();
        statistics.generationIdentities += 1;
        measure("generation");
        return { value, inputs, execution: executions };
      };
      measure("checkpoint");
      return { fingerprint, fingerprintGeneration, async fingerprintMany(requests) {
        const results = [];
        for (const request of requests) results.push(await fingerprint(request));
        return results;
      }, statistics: () => ({ ...statistics }) };
    },
    close() { generation += 1; },
  };
}

/**
 * Revalidate every requested suite with one union identity, producing compatible suite
 * fingerprints only for selectedRequests. Use [] for pure freshness checkpoints.
 */
export async function fingerprintTestInputsCheckpoint({ requests, selectedRequests = requests, ...options }) {
  const session = createTestInputFingerprintSession(options);
  try {
    const checkpoint = await session.checkpoint();
    const generationFingerprint = await checkpoint.fingerprintGeneration(requests);
    const fingerprints = await checkpoint.fingerprintMany(selectedRequests);
    return { generation: generationFingerprint.value, generationFingerprint, fingerprints };
  } finally { session.close(); }
}

/** Fingerprint one stable set of suite/variant overlays with a single fresh base. */
export async function fingerprintTestInputsMany({ requests, ...options }) {
  const session = createTestInputFingerprintSession(options);
  try { return await (await session.checkpoint()).fingerprintMany(requests); }
  finally { session.close(); }
}

/** Fingerprint current source/config/lock/tool inputs, including dirty and untracked non-ignored files. */
export async function fingerprintTestInputs({ suite, variant, ...options }) {
  return (await fingerprintTestInputsMany({ ...options, requests: [{ suite, variant }] }))[0];
}
