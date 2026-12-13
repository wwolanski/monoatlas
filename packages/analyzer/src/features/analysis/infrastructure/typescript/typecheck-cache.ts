import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { isJsonObject, parseJsonObject } from "#src/features/analysis/infrastructure/json/json-object.js";
import type { ConsumerCompiler } from "#src/features/analysis/infrastructure/typescript/consumer-compiler.types.js";
import type { CompilerRuntime } from "#src/features/analysis/infrastructure/typescript/typecheck-cache.types.js";
interface CacheInput {
  root: string;
  project: { configPath: string; parsed: { options: object }; references: string[] };
  runtime: CompilerRuntime;
  identity: { contentFingerprint?: string | null } | null;
  cold?: boolean;
}

const schema = 1;
const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const canonicalJson = (value: unknown) => JSON.stringify(value, (_, item: unknown): unknown => isJsonObject(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);

function canonicalPath(filename: string) {
  let ancestor = path.resolve(filename);
  const suffix = [];
  while (!fs.existsSync(ancestor)) {
    suffix.unshift(path.basename(ancestor));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  return path.join(fs.realpathSync(ancestor), ...suffix);
}

function cacheDirectory(root: string) {
  const setting = process.env.MONOATLAS_TYPECHECK_CACHE;
  if (setting === "off") return null;
  const base = process.platform === "win32" ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches")
      : process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  const requested = setting || path.join(base, "monoatlas", "typecheck");
  if (!path.isAbsolute(requested)) return null;
  const repository = fs.realpathSync(root);
  const directory = canonicalPath(requested);
  const relative = path.relative(repository, directory);
  if (relative === "" || relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) return null;
  return directory;
}

function compilerDigest(runtime: ConsumerCompiler) {
  const files = new Set([runtime.manifest, runtime.wrapper, runtime.platformManifest, runtime.binary]);
  return digest([...files].sort().map((file) => `${fs.realpathSync(file)}\0${digest(fs.readFileSync(file))}`).join("\0"));
}

function validBuildInfo(contents: string, version: string) {
  try {
    const info = parseJsonObject(contents);
    // TS 7's native compiler may evolve the internal state shape. Validate the
    // JSON envelope and version while the cache key already pins the compiler.
    return info.version === version && Array.isArray(info.fileNames) && Array.isArray(info.fileInfos);
  } catch { return false; }
}

function readState(filename: string, key: string, version: string): string | null {
  try {
    const entry = parseJsonObject(fs.readFileSync(filename, "utf8"));
    if (entry.schema === schema && entry.key === key && typeof entry.buildInfo === "string" &&
        entry.integrity === digest(entry.buildInfo) && validBuildInfo(entry.buildInfo, version)) return entry.buildInfo;
  } catch { /* Unavailable or corrupt state is a cold compilation. */ }
  return null;
}

function publishState(directory: string, filename: string, entry: { schema: number; key: string; buildInfo: string; integrity: string }) {
  const temporary = path.join(directory, `.publish-${process.pid}-${randomBytes(12).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(entry), { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, filename);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* Already published, or cache is unavailable. */ }
  }
}

/** Persist compiler state, never execution outcomes. Each invocation owns its working copy. */
export function prepareTypecheckBuildInfo({ root, project, runtime, identity, cold = false }: CacheInput): { filename: string; incremental: boolean; restored: boolean; discard(): void; commit(): void; close(): void; } {
  let directory: string | null;
  let key = "";
  let working: string | undefined;
  try {
    directory = cacheDirectory(root);
    if (directory && runtime.manifest && runtime.wrapper && runtime.platformManifest) {
      key = digest(canonicalJson({ schema, root: fs.realpathSync(root), project: fs.realpathSync(project.configPath),
        compiler: { binary: fs.realpathSync(runtime.binary), wrapper: fs.realpathSync(runtime.wrapper),
          manifest: fs.realpathSync(runtime.manifest), platformManifest: fs.realpathSync(runtime.platformManifest),
          version: runtime.version,
          fingerprint: identity?.contentFingerprint ?? compilerDigest({ ...runtime, manifest: runtime.manifest, wrapper: runtime.wrapper, platformManifest: runtime.platformManifest }) },
        options: { ...project.parsed.options, noEmit: true, incremental: true,
          assumeChangesOnlyAffectDirectDependencies: false, tsBuildInfoFile: null },
        references: project.references, directory, platform: process.platform, architecture: process.arch }));
      fs.mkdirSync(directory, { recursive: true });
      working = fs.mkdtempSync(path.join(directory, ".work-"));
    } else directory = null;
  } catch { directory = null; }
  // A read-only/unwritable cache must not prevent a real compiler invocation.
  working ??= fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-tsbuildinfo-"));
  const filename = path.join(working, "project.tsbuildinfo");
  const entryPath = directory ? path.join(directory, `${key}.json`) : null;
  const contents = entryPath && !cold ? readState(entryPath, key, runtime.version) : null;
  if (contents) {
    try { fs.writeFileSync(filename, contents); }
    catch { /* The compiler can rebuild without the cached state. */ }
  }
  return {
    filename,
    incremental: Boolean(directory),
    restored: contents !== null,
    discard() {
      try { fs.unlinkSync(filename); } catch { /* Missing state already means a cold compilation. */ }
    },
    commit() {
      if (!entryPath || !directory) return;
      try {
        const buildInfo = fs.readFileSync(filename, "utf8");
        if (validBuildInfo(buildInfo, runtime.version)) publishState(directory, entryPath,
          { schema, key, buildInfo, integrity: digest(buildInfo) });
      } catch { /* Persistence is best effort; the compiler result remains authoritative. */ }
    },
    close() {
      try { fs.rmSync(path.dirname(filename), { recursive: true, force: true }); } catch { /* Best-effort cleanup. */ }
    },
  };
}
