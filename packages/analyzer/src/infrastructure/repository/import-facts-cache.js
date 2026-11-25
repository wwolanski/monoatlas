import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CACHE_SCHEMA = 1;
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

function validateCacheDirectory(root, cacheDirectory) {
  if (!path.isAbsolute(cacheDirectory)) throw new TypeError("Import facts cache directory must be absolute.");
  const repository = fs.realpathSync(root);
  const requested = path.resolve(cacheDirectory);
  if (inside(repository, requested) || inside(repository, canonicalTarget(requested))) {
    throw new TypeError("Import facts cache directory must be outside the repository.");
  }
  return requested;
}

function validFact(fact) {
  if (!fact || typeof fact !== "object" || Array.isArray(fact)) return false;
  if (Object.keys(fact).some((key) => !["specifier", "form", "kind", "line", "column", "inlineTypes", "globPatterns"].includes(key))) return false;
  const glob = fact.form === "vite-glob";
  return (fact.specifier === null || typeof fact.specifier === "string") &&
    (glob ? fact.kind === "value" && Array.isArray(fact.globPatterns) && fact.globPatterns.length > 0 &&
      fact.globPatterns.every((pattern) => typeof pattern === "string")
      : fact.globPatterns === undefined && ["import", "re-export", "dynamic-import", "require"].includes(fact.form)) &&
    ["value", "type"].includes(fact.kind) && Number.isInteger(fact.line) && fact.line > 0 &&
    Number.isInteger(fact.column) && fact.column > 0 &&
    (fact.inlineTypes === undefined || typeof fact.inlineTypes === "boolean");
}

function factsIntegrity(facts) {
  return sha256(canonicalJson(facts));
}

function readEntry(filename, key) {
  try {
    const entry = JSON.parse(fs.readFileSync(filename, "utf8"));
    if (!entry || entry.schema !== CACHE_SCHEMA || entry.key !== key || !Array.isArray(entry.facts) ||
        !entry.facts.every(validFact) || entry.integrity !== factsIntegrity(entry.facts)) return null;
    return entry.facts;
  } catch {
    return null;
  }
}

function writeEntry(directory, filename, key, facts) {
  const entry = { schema: CACHE_SCHEMA, key, facts, integrity: factsIntegrity(facts) };
  const temporary = path.join(directory, `.repoatlas-import-facts-${process.pid}-${randomBytes(12).toString("hex")}.tmp`);
  let descriptor;
  try {
    fs.mkdirSync(directory, { recursive: true });
    descriptor = fs.openSync(temporary, "wx", 0o600);
    fs.writeFileSync(descriptor, `${JSON.stringify(entry)}\n`, "utf8");
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    try {
      fs.renameSync(temporary, filename);
      return true;
    } catch (error) {
      // A concurrent writer may already have published the same content key.
      if (readEntry(filename, key)) return false;
      throw error;
    }
  } finally {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* Cache writes are best effort. */ }
    }
    try { fs.unlinkSync(temporary); } catch { /* It may already have been renamed. */ }
  }
}

/** Opt-in disk cache for successful, parsed import syntax facts only. */
export function createImportFactsCache({ root, cacheDirectory, recognizerDigest, typescriptVersion }) {
  const directory = validateCacheDirectory(root, cacheDirectory);
  const stats = { kind: "import-syntax", hits: 0, misses: 0, writes: 0, ignored: 0 };
  const keyFor = ({ relativePath, scriptKind, source }) => sha256(canonicalJson({
    schema: CACHE_SCHEMA,
    relativePath: relativePath.replaceAll("\\", "/"),
    scriptKind,
    recognizerDigest,
    typescriptVersion,
    source: sha256(source),
  }));

  return {
    stats,
    get({ relativePath, scriptKind, source }) {
      const key = keyFor({ relativePath, scriptKind, source });
      let facts;
      try { facts = readEntry(path.join(directory, `${key}.json`), key); }
      catch { facts = null; }
      if (facts) {
        stats.hits += 1;
        return { key, facts };
      }
      stats.misses += 1;
      if (fs.existsSync(path.join(directory, `${key}.json`))) stats.ignored += 1;
      return { key, facts: null };
    },
    set(key, facts) {
      if (!Array.isArray(facts) || !facts.every(validFact)) {
        stats.ignored += 1;
        return;
      }
      try {
        if (writeEntry(directory, path.join(directory, `${key}.json`), key, facts)) stats.writes += 1;
      } catch {
        stats.ignored += 1;
      }
    },
  };
}

export const importFactsCacheSchema = CACHE_SCHEMA;
