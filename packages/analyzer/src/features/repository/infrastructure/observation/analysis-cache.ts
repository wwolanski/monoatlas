import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";
import { deflateRawSync, inflateRawSync } from "node:zlib";

import type { AnalysisCache, Stats } from "#src/features/repository/infrastructure/observation/analysis-cache.types.js";
import type { analysisSnapshot } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";
import { cacheDigest, resolutionObservations } from "#src/features/repository/infrastructure/observation/analysis-snapshot.js";
import { validateCacheDirectory } from "#src/features/repository/infrastructure/observation/file-facts-cache.js";

type Pending = Map<string, { kind: string; digest: string; payload: Buffer }>;

const MAX_ENTRY = 128 * 1024 * 1024;
const MAX_CACHE = 256 * 1024 * 1024;

function dynamicInputs(root: string) {
  let declared = process.env.MONOATLAS_CACHE_DYNAMIC;
  let keys: unknown;
  if (declared === undefined) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, ".monoatlas", "package.json"), "utf8")) as {
        monoatlasCacheInputs?: string; monoatlasCacheEnvironment?: unknown;
      };
      declared = manifest.monoatlasCacheInputs;
      keys = manifest.monoatlasCacheEnvironment;
    } catch { return null; }
  }
  if (declared !== "repository") return null;
  if (keys === undefined) keys = Object.keys(process.env);
  if (!Array.isArray(keys) || !keys.every((key) => typeof key === "string")) return null;
  const inputs = new Set([...keys, "NODE_ENV", "NODE_OPTIONS", "NODE_PATH", "PATH", "CI"]);
  inputs.delete("MONOATLAS_RUN_TRACE");
  return cacheDigest(JSON.stringify([...inputs].sort().map((key) => [key, process.env[key]])));
}

function databaseFile(root: string, override?: string) {
  const repository = fs.realpathSync(root);
  const directory = override ? validateCacheDirectory(repository, override) : path.join(repository, ".monoatlas", ".cache");
  if (!override && !fs.lstatSync(path.dirname(directory)).isDirectory()) return null;
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const physical = fs.realpathSync(directory);
  if (override ? physical === repository || physical.startsWith(repository + path.sep) : physical !== directory) return null;
  const filename = path.join(physical, "analysis.sqlite");
  for (const suffix of ["", "-wal", "-shm", "-journal"]) {
    const stat = fs.lstatSync(filename + suffix, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1)) return null;
  }
  if (!override && !fs.existsSync(path.join(directory, ".gitignore"))) {
    try { fs.writeFileSync(path.join(directory, ".gitignore"), "/.gitignore\n/analysis.sqlite*\n", { flag: "wx" }); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  return filename;
}

function pack(value: unknown) {
  const raw = serialize(value);
  if (raw.length > MAX_ENTRY) return null;
  return raw.length < 4096 ? Buffer.concat([Buffer.from([0]), raw])
    : Buffer.concat([Buffer.from([1]), deflateRawSync(raw, { level: 1 })]);
}

function unpack(data: Uint8Array) {
  const payload = data.subarray(1);
  return deserialize(data[0] === 0 ? payload : inflateRawSync(payload, { maxOutputLength: MAX_ENTRY })) as {
    value: unknown; probes?: ReturnType<typeof resolutionObservations>["files"];
  };
}

function close(db?: DatabaseSync) {
  try { db?.close(); } catch { /* Optional cache. */ }
}

// Partial indexes compare module bytes per row. Retaining the inventory's
// old script fingerprints here would invalidate every row on a single edit.
// Keep resolution identity, negative lookups and all non-module dependencies.
function entryProbes(kind: string, files: ReturnType<typeof resolutionObservations>["files"],
  root: string, modules: ReadonlyMap<string, string>) {
  if (["inventory", "context-index", "graph"].includes(kind)) return files;
  if (!["context-parts", "graph-parts", "resolutions"].includes(kind)) return;
  const probes = new Map(files);
  for (const [file, value] of files) {
    if (!value || typeof value !== "object" || !modules.has(path.relative(root, file).split(path.sep).join("/"))) continue;
    if (value.identity === undefined) probes.delete(file);
    else probes.set(file, value.identity);
  }
  return probes;
}

function publish(db: DatabaseSync, pending: Pending, used: Set<string>) {
  if (!pending.size) return true;
  try {
    db.exec("BEGIN IMMEDIATE");
    const insert = db.prepare("INSERT OR REPLACE INTO entries(kind, key, digest, payload) VALUES(?, ?, ?, ?)");
    for (const [key, { kind, digest, payload }] of pending) insert.run(kind, key, digest, payload);
    // Touch only the small directory, never rewrite a large provider result
    // just because another edit reused it. Pure reads still take no write lock.
    const touch = db.prepare("INSERT OR REPLACE INTO recent(key) VALUES(?)");
    for (const key of used) touch.run(key);
    for (const key of pending.keys()) touch.run(key);
    db.prepare(`DELETE FROM entries WHERE rowid IN (
      SELECT id FROM (SELECT entries.rowid AS id, sum(length(payload) + 128)
        OVER (ORDER BY recent.rowid DESC, entries.rowid DESC) AS bytes
        FROM entries LEFT JOIN recent USING(key)) WHERE bytes > ?
    )`).run(MAX_CACHE);
    db.exec("DELETE FROM recent WHERE NOT EXISTS (SELECT 1 FROM entries WHERE entries.key = recent.key)");
    db.exec("COMMIT");
    return true;
  } catch {
    if (db.isTransaction) db.exec("ROLLBACK");
    return false;
  }
}

function restoreAssetDigests(read: StatementSync, memoKey: string,
  integrity: (key: string, payload: Uint8Array) => string, memo: Map<string, string>) {
  const row = read.get(memoKey, "asset-digests", MAX_ENTRY + 1);
  if (!row?.payload || !(row.payload instanceof Uint8Array) || integrity(memoKey, row.payload) !== row.digest) return;
  const stored = unpack(row.payload).value;
  if (!(stored instanceof Map) || stored.size > 100000) return;
  for (const [key, value] of stored) {
    if (typeof key !== "string" || typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) continue;
    memo.set(key, value);
  }
}

/** Short WAL transactions only at publication. No DB lock is held during analysis. */
export function openAnalysisCacheWith(useAnalysisSnapshot: typeof analysisSnapshot, { root, config, cacheDirectory, providers = false, selection }: Parameters<typeof analysisSnapshot>[0] & { cacheDirectory?: string | null }): AnalysisCache | null {
  const override = cacheDirectory ?? process.env.MONOATLAS_ANALYSIS_CACHE;
  if (override === "off") return null;
  let db: DatabaseSync | undefined;
  try {
    const filename = databaseFile(root, override);
    if (!filename) return null;
    db = new DatabaseSync(filename, { timeout: 500 });
    db.exec(`PRAGMA trusted_schema = OFF;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS entries (
        kind TEXT NOT NULL, key TEXT UNIQUE NOT NULL, digest TEXT NOT NULL, payload BLOB NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS recent (key TEXT UNIQUE NOT NULL) STRICT`);
    const read = db.prepare("SELECT digest, payload FROM entries WHERE key = ? AND kind = ? AND length(payload) <= ?");
    const database = fs.statSync(filename, { bigint: true });
    function sameDatabase() {
      try {
        const current = fs.lstatSync(filename!, { bigint: true });
        return current.isFile() && current.ino === database.ino && current.dev === database.dev && current.nlink === 1n;
      } catch { return false; }
    }
    const integrity = (key: string, payload: Uint8Array) => cacheDigest(Buffer.concat([Buffer.from(key), payload]));
    const memoKey = cacheDigest(JSON.stringify(["asset-digests-v1", root]));
    const memo = new Map<string, string>();
    if (providers) {
      try { restoreAssetDigests(read, memoKey, integrity, memo); }
      catch { /* Missing or corrupt digests are rebuilt from bytes. */ }
    }
    const used = new Set<string>();
    if (memo.size) used.add(memoKey);
    const previousSize = memo.size;
    const snapshotOptions = { root, config, providers, memo: providers ? memo : undefined };
    const before = useAnalysisSnapshot({ ...snapshotOptions, selection });
    const observations = resolutionObservations();
    const declaredDynamicInputs = providers ? dynamicInputs(root) : null;
    const generation = cacheDigest(JSON.stringify([before.snapshot, before.installation, process.pid, randomUUID()]));
    const pending: Pending = new Map();
    const stats: Stats = { hits: {}, misses: {}, writes: {}, bypassed: {}, invalid: 0 };
    const count = (group: Record<string, number>, kind: string) => { group[kind] = (group[kind] ?? 0) + 1; };
    const entryKey = (kind: string, key: string) => cacheDigest(JSON.stringify([before.namespace, kind, key]));
    return {
      ...before, fileDigests: snapshotOptions.memo, generation, stats, dynamicInputs: declaredDynamicInputs, observeFile: observations.observeFile,
      observeScript: observations.observeScript,
      freshness() {
        const causes: NonNullable<Stats["freshnessCauses"]> = [];
        let unknown = false;
        try {
          const after = useAnalysisSnapshot(snapshotOptions);
          if (before.selection.status === "unavailable" || after.selection.status === "unavailable") {
            causes.push("selection"); unknown = true;
          }
          if (before.snapshot !== after.snapshot) causes.push("cache-input");
          if (before.installation !== after.installation) causes.push("installation");
        } catch { causes.push("cache-verification"); unknown = true; }
        try { if (!observations.current()) causes.push("observed-dependency"); }
        catch { causes.push("cache-verification"); unknown = true; }
        try { if (providers && declaredDynamicInputs !== dynamicInputs(root)) causes.push("dynamic-input"); }
        catch { causes.push("cache-verification"); unknown = true; }
        stats.freshnessCauses = [...new Set(causes)];
        return unknown ? "unknown" : causes.length ? "stale-inputs" : "current";
      },
      get<T = unknown>(kind: string, id: string): T | undefined {
        if (before.selection.status === "unavailable") return undefined;
        try {
          const key = entryKey(kind, id);
          const row = sameDatabase() && read.get(key, kind, MAX_ENTRY + 1);
          if (row && row.payload instanceof Uint8Array && integrity(key, row.payload) === row.digest) {
            const entry = unpack(row.payload);
            if (!entry.probes || observations.current(entry.probes)) {
              used.add(key);
              count(stats.hits, kind);
              return entry.value as T;
            }
          }
          if (row) stats.invalid++;
        } catch { stats.invalid++; }
        count(stats.misses, kind);
        return undefined;
      },
      put(kind: string, id: string, value: unknown) {
        if (before.selection.status === "unavailable") return;
        try {
          const key = entryKey(kind, id);
          const payload = pack({ value, probes: entryProbes(kind, observations.files, root, before.modules) });
          if (payload) pending.set(key, { kind, payload, digest: integrity(key, payload) });
        } catch { stats.invalid++; }
      },
      commit(allowWrite = true) {
        try {
          const freshness = this.freshness();
          if (freshness !== "current") {
            stats.freshness = freshness;
            return false;
          }
          if (!sameDatabase()) {
            stats.bypassed.storage = "database-replaced";
            return true;
          }
          if (allowWrite) {
            const kinds = Array.from(pending.values(), ({ kind }) => kind);
            if (memo.size > previousSize) {
              // Bound old inode stamps even across repeated installations.
              for (const key of memo.keys()) {
                if (memo.size <= 100000) break;
                memo.delete(key);
              }
              const payload = pack({ value: memo });
              if (payload) pending.set(memoKey, { kind: "asset-digests", payload, digest: integrity(memoKey, payload) });
            }
            if (publish(db!, pending, used)) for (const kind of kinds) count(stats.writes, kind);
            else stats.invalid++;
          }
          return true;
        } catch { return false; }
        finally {
          // A later commit must never resurrect rejected or interrupted work.
          pending.clear();
        }
      },
      close: () => close(db),
    };
  } catch {
    close(db);
    return null;
  }
}
