import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const CACHE_SCHEMA = 2;
const MEMORY_CACHE_MAX_ENTRIES = 4096;
const MEMORY_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const MEMORY_CACHE_MAX_ENTRY_BYTES = 256 * 1024;
const memoryFacts = new Map();
let memoryFactsBytes = 0;
const sha256 = (value) => createHash("sha256").update(value).digest("hex");
const canonicalJson = (value) => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);

function inside(parent, target) {
  const relative = path.relative(parent, target);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function canonicalTarget(filename) {
  let current = path.resolve(filename);
  const suffix = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    suffix.unshift(path.basename(current));
    current = parent;
  }
  return path.resolve(fs.realpathSync(current), ...suffix);
}

export function validateCacheDirectory(root, cacheDirectory) {
  if (!path.isAbsolute(cacheDirectory)) throw new TypeError("Import facts cache directory must be absolute.");
  const repository = fs.realpathSync(root);
  const requested = path.resolve(cacheDirectory);
  if (inside(repository, requested) || inside(repository, canonicalTarget(requested))) {
    throw new TypeError("Import facts cache directory must be outside the repository.");
  }
  return requested;
}

export function defaultImportFactsCacheDirectory(root) {
  if (process.env.MONOATLAS_ANALYSIS_CACHE === "off") return undefined;
  const base = process.platform === "win32" ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches")
      : process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  try {
    return validateCacheDirectory(root, process.env.MONOATLAS_ANALYSIS_CACHE || path.join(base, "monoatlas", "import-facts"));
  } catch {
    return undefined;
  }
}

function factsIntegrity(facts) {
  return sha256(canonicalJson(facts));
}

function rememberFacts(key, facts) {
  const serialized = JSON.stringify(facts);
  const size = Buffer.byteLength(serialized);
  if (size > MEMORY_CACHE_MAX_ENTRY_BYTES) return;
  const existing = memoryFacts.get(key);
  if (existing) {
    memoryFacts.delete(key);
    memoryFactsBytes -= existing.size;
  }
  while (memoryFacts.size >= MEMORY_CACHE_MAX_ENTRIES || memoryFactsBytes + size > MEMORY_CACHE_MAX_BYTES) {
    const oldestKey = memoryFacts.keys().next().value;
    if (oldestKey === undefined) break;
    memoryFactsBytes -= memoryFacts.get(oldestKey).size;
    memoryFacts.delete(oldestKey);
  }
  memoryFacts.set(key, { facts: JSON.parse(serialized), size });
  memoryFactsBytes += size;
}

function readEntry(filename, key, validateFacts) {
  try {
    const entry = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (!entry || entry.schema !== CACHE_SCHEMA || entry.key !== key || !validateFacts(entry.facts) || entry.integrity !== factsIntegrity(entry.facts)) return null;
    return entry.facts;
  } catch {
    return null;
  }
}

function writeEntry(directory, filename, key, facts, validateFacts) {
  const entry = { schema: CACHE_SCHEMA, key, facts, integrity: factsIntegrity(facts) };
  const temporary = path.join(directory, `.monoatlas-file-facts-${process.pid}-${randomBytes(12).toString("hex")}.tmp`);
  let descriptor;
  try {
    fs.mkdirSync(directory, { recursive: true });
    descriptor = fs.openSync(temporary, "wx", 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(entry)}\n`, "utf8");
    fs.closeSync(descriptor);
    descriptor = undefined;
    try {
      fs.renameSync(temporary, filename);
      return true;
    } catch (error) {
      // A concurrent writer may already have published the same content key.
      if (readEntry(filename, key, validateFacts)) return false;
      throw error;
    }
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* Cache writes are best effort. */ }
    }
    try { fs.unlinkSync(temporary); } catch { /* It may already have been renamed. */ }
  }
}

/** Reuse parser facts only for identical file bytes and recognizer identity. */
export function createFileFactsCache({ root, cacheDirectory, kind, recognizerDigest, typescriptVersion, validateFacts }) {
  const directory = cacheDirectory === undefined ? null : validateCacheDirectory(root, cacheDirectory);
  const stats = { kind, hits: 0, memoryHits: 0, misses: 0, writes: 0, ignored: 0 };
  const keyFor = ({ relativePath, scriptKind, source }) => sha256(canonicalJson({
    schema: CACHE_SCHEMA,
    kind,
    relativePath: relativePath.replaceAll("\\", "/"),
    scriptKind,
    recognizerDigest,
    typescriptVersion,
    source: sha256(source),
  }));
  const persist = (key, facts) => {
    if (!directory) return;
    try {
      if (writeEntry(directory, path.join(directory, `${key}.json`), key, facts, validateFacts)) stats.writes += 1;
    } catch {
      stats.ignored += 1;
    }
  };

  return {
    stats,
    get({ relativePath, scriptKind, source }) {
      const key = keyFor({ relativePath, scriptKind, source });
      const memoryEntry = memoryFacts.get(key);
      if (memoryEntry) {
        memoryFacts.delete(key);
        memoryFacts.set(key, memoryEntry);
        stats.hits += 1;
        stats.memoryHits += 1;
        if (directory && !fs.existsSync(path.join(directory, `${key}.json`))) persist(key, memoryEntry.facts);
        return { key, facts: memoryEntry.facts };
      }
      let facts;
      try { facts = directory ? readEntry(path.join(directory, `${key}.json`), key, validateFacts) : null; }
      catch { facts = null; }
      if (facts) {
        rememberFacts(key, facts);
        stats.hits += 1;
        return { key, facts };
      }
      stats.misses += 1;
      if (directory && fs.existsSync(path.join(directory, `${key}.json`))) stats.ignored += 1;
      return { key, facts: null };
    },
    set(key, facts) {
      if (!validateFacts(facts)) {
        stats.ignored += 1;
        return;
      }
      rememberFacts(key, facts);
      persist(key, facts);
    },
  };
}

export const fileFactsCacheSchema = CACHE_SCHEMA;
