import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, readFile, readlink, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { promisify } from "node:util";

import type { TestingSuiteDeclaration } from "#src/features/architecture/index.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { testingRuntimeInputs } from "#src/features/testing/infrastructure/runner/runtime-inputs.js";

interface FingerprintSuite extends Partial<Pick<TestingSuiteDeclaration, "id" | "runnerVersion" | "cwd" | "config" | "command" | "timeoutMs" | "retryPolicy" | "executionPolicy">> {
  runner?: string;
  owner?: string;
  files?: { include?: readonly string[]; exclude?: readonly string[] };
  coverage?: { mode?: string };
  environment?: string;
  requiredCapabilities?: readonly string[];
  environmentVariables?: Record<string, { classification: string; required?: boolean } | undefined>;
  participants?: readonly object[];
  prerequisites?: readonly { argv: readonly string[]; cwd: string; timeoutMs?: number }[];
}
interface Digest { path: string; sha256: string | null; status?: string }
interface FingerprintRequest {
  suite: FingerprintSuite;
  variant?: { id?: string; project?: string | null; platform?: string; shards?: readonly string[]; shard?: string };
  environment?: NodeJS.ProcessEnv;
}
interface SessionOptions {
  root: string;
  system?: { owners?: readonly { owner?: string; root?: string; sourceRoots?: readonly string[]; testRoot: string }[] };
  respectGitignore?: boolean;
  environment?: NodeJS.ProcessEnv;
  fingerprintSecretValue?: (value: string, root: string) => string | Promise<string>;
  onMeasurement?: (measurement: { phase: string; generation: number; [field: string]: string | number }) => void;
}
interface BatchOptions extends SessionOptions { requests: readonly FingerprintRequest[] }
type ExecutionInputs = {
  suite: (Pick<FingerprintSuite, "id" | "runner" | "runnerVersion" | "cwd" | "config" | "files" | "coverage" | "retryPolicy" |
    "requiredCapabilities" | "timeoutMs" | "environment" | "executionPolicy"> & {
    variant: string | null;
    project: string | null;
    platform: string | null;
    shards: readonly string[];
    commandSha256: string | null;
    participantsSha256: string;
    prerequisites: { argvSha256: string; cwd: string; timeoutMs?: number }[];
  }) | null;
  systemSha256: string;
  repository: { worktreeId: string; revision: string | null };
  node: string;
  nodeOptionsSha256: string;
  platform: NodeJS.Platform;
  arch: NodeJS.Architecture;
  environment: Awaited<ReturnType<typeof selectedEnvironmentInputs>>;
};
type InputFingerprint = { algorithm: "sha256"; value: string; inputs: Digest[]; execution: ExecutionInputs };
type GenerationFingerprint = { value: string; inputs: Digest[]; execution: ExecutionInputs[] };
interface FingerprintCheckpoint {
  fingerprint(request: FingerprintRequest): Promise<InputFingerprint>;
  fingerprintGeneration(requests: readonly FingerprintRequest[]): Promise<GenerationFingerprint>;
  fingerprintMany(requests: readonly FingerprintRequest[]): Promise<InputFingerprint[]>;
  statistics(): Record<string, number>;
}
interface FingerprintSession {
  checkpoint(): Promise<FingerprintCheckpoint>;
  close(): void;
}


const execFileAsync = promisify(execFile);
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const IGNORED_TOOL_OUTPUT = /(^|\/)(?:\.git|\.codegraph|node_modules|coverage|dist|test-results|playwright-report)(\/|$)/;
const ANALYSIS_CACHE_OUTPUT = /^\.monoatlas\/\.cache\/(?:\.gitignore|analysis\.sqlite(?:-wal|-shm|-journal)?)$/;
const isRepositoryInput = (file: string) => !IGNORED_TOOL_OUTPUT.test(file) && !ANALYSIS_CACHE_OUTPUT.test(file);
const TOOL_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lockb"]);
const SKIP_DIRECTORIES = new Set([".git", ".codegraph", "node_modules", "coverage", "dist", "test-results", "playwright-report"]);
const STREAM_DIGEST_THRESHOLD = 1024 * 1024;

const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;
const inside = (root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

async function scanDirectory(root: string, directory: string) {
  try { return await readdir(directory, { withFileTypes: true }); }
  catch (error) {
    // A concurrent build can remove a temporary subtree between listing and descent.
    if (directory !== root && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function gitFiles(root: string, system: SessionOptions["system"], selection: ReturnType<typeof observeRepositorySelection>) {
  const diskFiles: string[] = [];
  const visit = async (directory: string, prefix = "") => {
    for (const entry of await scanDirectory(root, directory)) {
      if (entry.isDirectory() && SKIP_DIRECTORIES.has(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(path.join(directory, entry.name), relative);
      else if (entry.isFile() || entry.isSymbolicLink()) diskFiles.push(relative);
    }
  };
  await visit(root);
  const disk = new Set(diskFiles.filter(isRepositoryInput));
  const indexed = selection.trackedPaths.filter(isRepositoryInput);
  // Keep the conservative disk scan so ignored local runner fixtures remain
  // dependencies, and add indexed paths so deletions remain fingerprint inputs.
  const files = [...new Set([...disk, ...indexed])].sort(compareText);
  // Ignore only repository-ignored build products. A blanket Git exclusion would
  // also hide local source, configuration, and test fixtures used by runners.
  const buildRoots = new Set<string>();
  for (const owner of system?.owners ?? []) {
    if (owner?.root === undefined) continue;
    for (const directory of ["build", "release", "releases", ".cache"]) buildRoots.add(path.posix.join(owner.root, directory));
  }
  for (const file of disk) {
    if (!/\.(?:cs|fs|vb)proj$/i.test(file)) continue;
    for (const directory of ["bin", "obj"]) buildRoots.add(path.posix.join(path.posix.dirname(file), directory));
  }
  const isIgnoredOutput = (file: string) => {
    if (selection.classify(file).visible) return false;
    for (let parent = path.posix.dirname(file); parent !== "."; parent = path.posix.dirname(parent)) {
      if (buildRoots.has(parent)) return true;
    }
    return false;
  };
  return { files, isIgnoredOutput };
}

async function contentDigest(root: string, relative: string, statistics: { repositoryFilesRead: number; repositoryBytesRead: number }) {
  const filename = path.join(root, relative);
  try {
    const stat = await lstat(filename);
    if (stat.isSymbolicLink()) return sha256(`symlink:${await readlink(filename)}`);
    if (!stat.isFile()) return sha256(`non-file:${stat.mode}`);
    if (stat.size >= STREAM_DIGEST_THRESHOLD) {
      const hash = createHash("sha256");
      let bytes = 0;
      for await (const chunk of createReadStream(filename, { highWaterMark: 256 * 1024 }) as AsyncIterable<Buffer>) {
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
    if ((error as { code?: string | number })?.code === "ENOENT") return null;
    throw error;
  }
}

async function pathHasNoSymlinkAncestors(root: string, target: string) {
  if (!inside(root, target)) return false;
  let current = root;
  const relative = path.relative(root, target);
  for (const segment of relative ? relative.split(path.sep) : []) {
    current = path.join(current, segment);
    try {
      if ((await lstat(current)).isSymbolicLink()) return false;
    } catch (error) {
      if ((error as { code?: string | number })?.code === "ENOENT") return false;
      throw error;
    }
  }
  return true;
}

function repositoryRelative(root: string, filename: string) {
  return path.relative(root, filename).split(path.sep).join("/");
}

async function collectCommandPathInputs(root: string, suite: FingerprintSuite, isIgnoredOutput: (file: string) => boolean) {
  const files = new Set<string>();
  const addFile = (filename: string) => files.add(repositoryRelative(root, filename));
  const readDirectory = async (directory: string, { recursive = false, skipRootDocs = false } = {}) => {
    const visit = async (current: string, relative = "") => {
      const entries = (await scanDirectory(root, current)).sort((left, right) => compareText(left.name, right.name));
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue;
        if (!relative && skipRootDocs && new Set(["docs", "backlog"]).has(entry.name)) continue;
        if (entry.isDirectory()) {
          if (recursive && !SKIP_DIRECTORIES.has(entry.name)) await visit(path.join(current, entry.name), relative ? `${relative}/${entry.name}` : entry.name);
        } else if (entry.isFile()) {
          const file = repositoryRelative(root, path.join(current, entry.name));
          if (!ANALYSIS_CACHE_OUTPUT.test(file) && !isIgnoredOutput(file)) files.add(file);
        }
      }
    };
    await visit(directory);
  };
  const addCandidate = async (rawValue: unknown, cwd: string, { siblingFiles = false } = {}) => {
    if (typeof rawValue !== "string" || !rawValue || rawValue.startsWith("-")) return null;
    const filename = path.resolve(cwd, rawValue);
    if (!inside(root, filename) || !await pathHasNoSymlinkAncestors(root, filename)) return null;
    let stat;
    try { stat = await lstat(filename); }
    catch (error) { if ((error as { code?: string | number })?.code === "ENOENT") return null; throw error; }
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
  const candidateForArgument = (argument: unknown) => {
    if (typeof argument !== "string") return null;
    if (argument.startsWith("--project=")) return argument.slice("--project=".length);
    return argument.startsWith("-") ? null : argument;
  };
  const cwdFor = (relative: unknown) => path.resolve(root, typeof relative === "string" ? relative : ".");

  const command = suite?.command;
  if (command && typeof command === "object") {
    const cwd = cwdFor(suite.cwd);
    const args: readonly string[] = Array.isArray(command.args) ? command.args : [];
    const values = [command.executable, ...args];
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
async function mapInputs(files: readonly string[], digest: (path: string) => Promise<string | null>) {
  const inputs = new Array<Digest>(files.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(16, files.length) }, async () => {
    while (cursor < files.length) {
      const index = cursor++;
      inputs[index] = { path: files[index], sha256: await digest(files[index]) };
    }
  }));
  return inputs;
}

function suitePathInputs(suite: FingerprintSuite) {
  return [suite?.config, ...(suite?.files?.include ?? []), ...(suite?.files?.exclude ?? []),
    ...(suite?.prerequisites ?? []).flatMap((step) => [step.cwd, ...(step.argv ?? [])]
      .filter((entry) => typeof entry === "string" && !entry.startsWith("-") && !entry.includes(" ")))].filter((value): value is string => Boolean(value));
}

async function selectedEnvironmentInputs(suite: FingerprintSuite, environment: NodeJS.ProcessEnv, root: string, fingerprintSecretValue?: SessionOptions["fingerprintSecretValue"]) {
  const selected: Record<string, { classification: string | null; present?: boolean; fingerprint?: string; sha256?: string }> = {};
  const declarations: NonNullable<FingerprintSuite["environmentVariables"]> = { ...(suite?.executionPolicy ? {
    MONOATLAS_TEST_WORKERS: { classification: "public" }, MONOATLAS_CI_TEST_WORKERS: { classification: "public" },
  } : {}), ...suite?.environmentVariables };
  for (const key of Object.keys(declarations).sort()) {
    const declaration = declarations[key];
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
        Object.assign(error, { code: "SECRET_ENV_FINGERPRINT_UNAVAILABLE" });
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
export function createTestInputFingerprintSession({ root, system, respectGitignore, environment = process.env, fingerprintSecretValue, onMeasurement }: SessionOptions): FingerprintSession {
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
      const measure = (phase: string) => onMeasurement?.({ phase, generation: currentGeneration, ...statistics });
      const contents = new Map<string, Promise<string | null>>();
      const digest = (file: string) => {
        assertCurrent();
        statistics.contentRequests += 1;
        if (contents.has(file)) statistics.contentCacheHits += 1;
        else contents.set(file, contentDigest(absoluteRoot, file, statistics));
        return contents.get(file)!;
      };
      const selection = observeRepositorySelection(absoluteRoot);
      const { files, isIgnoredOutput } = await gitFiles(absoluteRoot, currentSystem, selection);
      const selectionInput: Digest = { path: "repository:selection", sha256: selection.digest,
        status: selection.status === "unavailable" ? "unavailable" : respectGitignore === false ? "disabled" : selection.status };
      const scopeRoots = (currentSystem?.owners ?? []).flatMap((entry) => entry ? [...(entry.sourceRoots ?? []), entry.testRoot] : [])
        .filter((entry) => typeof entry === "string" && entry).map((entry) => path.posix.normalize(entry));
      const commonFiles = files.filter((file) => !isIgnoredOutput(file) && (scopeRoots.some((scope) =>
        scope === "." || file === scope || file.startsWith(`${scope}/`)) ||
        file === ".monoatlas" || file.startsWith(".monoatlas/") || TOOL_FILES.has(path.posix.basename(file)) ||
        /(^|\/)(?:vitest|playwright|node-test)[^/]*\.config\.[cm]?[jt]sx?$/.test(file) || path.posix.basename(file) === "package.json"));
      await mapInputs(commonFiles, digest);
      const runtimeInputs = await testingRuntimeInputs();
      statistics.runtimeInputFiles = runtimeInputs.length;
      let revision = null;
      try { revision = (await execFileAsync("git", ["rev-parse", "HEAD"], { cwd: absoluteRoot })).stdout.trim(); } catch { /* Standalone fixture without Git. */ }
      assertCurrent();
      const systemSha256 = sha256(JSON.stringify(currentSystem ?? {}));
      const worktreeId = sha256(absoluteRoot);
      const commands = new Map<string, Promise<string[]>>();
      const runnerManifests = new Map<string, Promise<Digest | null>>();
      const runnerManifest = (packageForRunner: string) => {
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
      const buildOverlay = async ({ suite, variant, environment: requestEnvironment = currentEnvironment }: FingerprintRequest) => {
        assertCurrent();
        const commandKey = JSON.stringify([suite?.cwd, suite?.command, suite?.prerequisites]);
        if (!commands.has(commandKey)) {
          statistics.commandCollections += 1;
          commands.set(commandKey, collectCommandPathInputs(absoluteRoot, suite, isIgnoredOutput));
        }
        const commandFiles = await commands.get(commandKey)!;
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
            timeoutMs: suite.timeoutMs, environment: suite.environment, executionPolicy: suite.executionPolicy, variant: variant?.id ?? null,
            project: variant?.project ?? null, platform: variant?.platform ?? null, shards: variant?.shards ?? [], commandSha256: suite.command ? sha256(JSON.stringify(suite.command)) : null,
            participantsSha256: sha256(JSON.stringify(suite.participants ?? [])),
            prerequisites: suite.prerequisites?.map((step) => ({ argvSha256: sha256(JSON.stringify(step.argv)), cwd: step.cwd, timeoutMs: step.timeoutMs })) ?? [] } : null,
          systemSha256, repository: { worktreeId, revision },
          node: process.version, nodeOptionsSha256: sha256(requestEnvironment.NODE_OPTIONS ?? ""), platform: process.platform, arch: process.arch, environment: selectedEnvironment,
        };
        return { extraFiles, manifests, execution };
      };
      const fingerprint = async (request: FingerprintRequest) => {
        const { extraFiles, manifests, execution } = await buildOverlay(request);
        const selected = new Set([...commonFiles, ...extraFiles]);
        const inputs = await mapInputs([...selected].sort(compareText), digest);
        inputs.push(selectionInput, ...runtimeInputs.map((input) => ({ ...input })), ...manifests.map((input) => ({ ...input })));
        const material = JSON.stringify({ files: inputs, execution });
        assertCurrent();
        statistics.fingerprints += 1;
        measure("fingerprint");
        return { algorithm: "sha256" as const, value: sha256(material), inputs, execution };
      };
      // This identity protects all requested dependencies while serializing the shared
      // manifest once. It is an internal generation identity, not persisted suite evidence.
      const fingerprintGeneration = async (requests: readonly FingerprintRequest[]) => {
        assertCurrent();
        const selected = new Set(commonFiles);
        const manifests = new Map<string, Digest>();
        const executions = [];
        for (const request of requests) {
          const overlay = await buildOverlay(request);
          for (const file of overlay.extraFiles) selected.add(file);
          for (const manifest of overlay.manifests) manifests.set(manifest.path, manifest);
          executions.push(overlay.execution);
        }
        const inputs = await mapInputs([...selected].sort(compareText), digest);
        inputs.push(selectionInput, ...runtimeInputs, ...[...manifests.values()].sort((left, right) => compareText(left.path, right.path)));
        const value = sha256(JSON.stringify({ files: inputs, executions }));
        assertCurrent();
        statistics.generationIdentities += 1;
        measure("generation");
        return { value, inputs, execution: executions };
      };
      measure("checkpoint");
      return { fingerprint, fingerprintGeneration, async fingerprintMany(requests: readonly FingerprintRequest[]) {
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
export async function fingerprintTestInputsCheckpoint({ requests, selectedRequests = requests, ...options }: BatchOptions & { selectedRequests?: readonly FingerprintRequest[] }): Promise<{
  generation: string; generationFingerprint: GenerationFingerprint; fingerprints: InputFingerprint[];
}> {
  const session = createTestInputFingerprintSession(options);
  try {
    const checkpoint = await session.checkpoint();
    const generationFingerprint = await checkpoint.fingerprintGeneration(requests);
    const fingerprints = await checkpoint.fingerprintMany(selectedRequests);
    return { generation: generationFingerprint.value, generationFingerprint, fingerprints };
  } finally { session.close(); }
}

/** Fingerprint one stable set of suite/variant overlays with a single fresh base. */
export async function fingerprintTestInputsMany({ requests, ...options }: BatchOptions): Promise<InputFingerprint[]> {
  const session = createTestInputFingerprintSession(options);
  try { return await (await session.checkpoint()).fingerprintMany(requests); }
  finally { session.close(); }
}

/** Fingerprint current source/config/lock/tool inputs, including dirty and untracked non-ignored files. */
export async function fingerprintTestInputs({ suite, variant, ...options }: SessionOptions & FingerprintRequest): Promise<InputFingerprint> {
  return (await fingerprintTestInputsMany({ ...options, requests: [{ suite, variant }] }))[0];
}
