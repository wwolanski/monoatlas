/*
 * @scenario-id monoatlas-analyzer-repository-analysis-cache
 * @targets package:analyzer
 * @scenario Replay completed work only for the same repository inputs
 * @flow Write a local SQLite generation → change a source or dependency → read the next generation.
 * @expect Stale and corrupt entries are discarded while complete evidence survives a cache hit.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, expect, it, vi } from "vitest";

import { analyzeRepository, getAgentContext } from "@monoatlas/analyzer";

import { linkConsumerTypeScript } from "../../../../../scripts/acceptance/fixtures/typescript.mjs";
import { explicitFixtureConfig } from "../../../../../tests/support/explicit-fixture-config.js";
import { openAnalysisCache } from "../../../src/features/repository/composition/operations/cache.js";
import { collectTestingInventory, observeSemanticPortTypes } from "../../../src/features/repository/composition/operations/typescript-observations.js";
import { workspaceInputFingerprint } from "../../../src/features/repository/composition/operations/workspace.js";

const roots: string[] = [];
const sessions: NonNullable<ReturnType<typeof openAnalysisCache>>[] = [];
afterEach(() => {
  for (const session of sessions.splice(0)) session.close();
  for (const root of roots.splice(0)) fs.rmSync(root, { force: true, recursive: true });
  vi.unstubAllEnvs();
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-snapshot-"));
  roots.push(root);
  vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", undefined);
  const write = (file: string, contents: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), contents);
  };
  write(".monoatlas/config.yaml", "{}");
  write("entry.js", "export const entry = 1;");
  const tryOpen = (providers = false) => {
    const cache = openAnalysisCache({ root, providers, config: { model: { fingerprint: "config" } } });
    if (cache) sessions.push(cache);
    return cache;
  };
  const open = (providers = false) => {
    const cache = tryOpen(providers);
    if (!cache) throw new Error("Expected an open cache for the fixture.");
    return cache;
  };
  return { root, write, open, tryOpen, database: path.join(root, ".monoatlas/.cache/analysis.sqlite") };
}

it("isolates pending writes, checks checksums and never fingerprints its own SQLite journals", () => {
  const { root, open, database } = fixture();
  const before = workspaceInputFingerprint(root);
  const first = open();
  const second = open();
  expect(first.generation).toBeTruthy();
  expect(first.generation).not.toBe(second.generation);
  expect(first.freshness()).toBe("current");
  first.put("test", first.snapshot, new Map([["name", "a".repeat(9000)]]));
  expect(second.get("test", second.snapshot)).toBeUndefined();
  expect(first.commit()).toBe(true);
  const replayed = second.get("test", second.snapshot);
  if (!(replayed instanceof Map)) throw new TypeError("Expected the cached map.");
  expect(replayed.get("name")).toHaveLength(9000);
  expect(workspaceInputFingerprint(root)).toBe(before);
  const db = new DatabaseSync(database);
  try { db.exec("UPDATE entries SET payload = x'0000'"); }
  finally { db.close(); }
  expect(second.get("test", second.snapshot)).toBeUndefined();
  expect(second.stats.invalid).toBe(1);
  second.put("test", second.snapshot, "repaired");
  expect(second.commit()).toBe(true);
  expect(first.get("test", first.snapshot)).toBe("repaired");
});

it("rejects pending and warm lightweight generations after an index-only visibility change", () => {
  const { root, write, open } = fixture();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  write(".gitignore", "generated.js\n.gitignore\n");
  write("generated.js", "export const generated = 1;");
  const before = open();
  before.put("test", before.inventorySnapshot, "old inventory");
  expect(before.commit()).toBe(true);
  const warm = open();
  expect(warm.get("test", warm.inventorySnapshot)).toBe("old inventory");
  const pending = open();
  pending.put("test", pending.inventorySnapshot, "obsolete inventory");
  git("add", "-f", "generated.js");
  expect(warm.commit()).toBe(false);
  expect(pending.commit()).toBe(false);
  const after = open();
  expect(after.inventorySnapshot).not.toBe(before.inventorySnapshot);
  expect(after.get("test", after.inventorySnapshot)).toBeUndefined();
});

it("does not publish cache evidence when Git metadata is present but unavailable", () => {
  const { write, open } = fixture();
  write(".git", "gitdir: ./missing-worktree-metadata\n");
  write(".gitignore", "entry.js\n");
  const cache = open();
  expect(cache.selection.status).toBe("unavailable");
  expect(cache.selection.classify("entry.js")).toMatchObject({ visible: true, reason: "unavailable" });
  cache.put("test", cache.snapshot, "unverified");
  expect(cache.freshness()).toBe("unknown");
  expect(cache.commit()).toBe(false);
  expect(cache.get("test", cache.snapshot)).toBeUndefined();
});

it("keeps exclusion provenance when context populates the inventory before check", async () => {
  const { root, write } = fixture();
  linkConsumerTypeScript(root);
  const config = explicitFixtureConfig({ applications: {}, ignores: ["build-cache/**", "tools/**"],
    typescript: { projects: [], lintProject: null },
    tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } });
  write(".monoatlas/config.yaml", JSON.stringify(config));
  write(".gitignore", "/build-cache/\n");
  write("build-cache/temporary.js", "");
  write("tools/sample.js", "");
  await getAgentContext({ root, target: "entry.js", requireIndex: true });
  const warm = await analyzeRepository({ root });
  expect(warm.performance).toHaveProperty("cache.hits.inventory", 1);
  vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
  const uncached = await analyzeRepository({ root });
  expect(uncached.workspace?.excluded).toEqual(expect.arrayContaining([
    expect.objectContaining({ path: "build-cache", reason: "gitignore" }),
    expect.objectContaining({ path: "tools", reason: "configured-ignore" }),
  ]));
  expect(warm.workspace?.excluded).toEqual(uncached.workspace?.excluded);
  expect(warm.evidenceFingerprint).toBe(uncached.evidenceFingerprint);
});

it("keeps cached and uncached analysis equivalent after nested rule and tracking changes", async () => {
  const { root, write } = fixture();
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
  git("init", "-q");
  linkConsumerTypeScript(root);
  const config = explicitFixtureConfig({ applications: {}, typescript: { projects: [], lintProject: null },
    tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } });
  write(".monoatlas/config.yaml", JSON.stringify(config));
  write(".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  write("nested/.gitignore", ".gitignore\ngenerated.js\n");
  write("nested/generated.js", "export const value = 1;");
  write("entry.js", "import './nested/generated.js';");
  const run = () => analyzeRepository({ root });
  async function expectParity() {
    const cold = await run();
    const warm = await run();
    vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
    const uncached = await run();
    vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", undefined);
    expect(warm.evidenceFingerprint).toBe(cold.evidenceFingerprint);
    expect(uncached.evidenceFingerprint).toBe(cold.evidenceFingerprint);
    expect(warm.freshness.status).toBe("current");
    return warm;
  }
  const ignored = await expectParity();
  expect(ignored.workspace?.excluded).toEqual(expect.arrayContaining([expect.objectContaining({ path: "nested/generated.js", reason: "gitignore" })]));
  git("add", "-f", "nested/generated.js");
  const tracked = await expectParity();
  expect(tracked.workspace?.files).toEqual(expect.arrayContaining([expect.objectContaining({ path: "nested/generated.js" })]));
  expect(tracked.workspace?.selection?.digest).not.toBe(ignored.workspace?.selection?.digest);
});

it.runIf(process.platform !== "win32")("quarantines staged writes when the open database has been replaced", () => {
  const { open, database } = fixture();
  const writer = open(true);
  writer.put("test", writer.snapshot, "obsolete generation");
  fs.renameSync(database, database + ".old");
  fs.writeFileSync(database, "replacement");
  expect(writer.commit()).toBe(true);
  expect(writer.stats.bypassed.storage).toBe("database-replaced");
  expect(writer.get("test", writer.snapshot)).toBeUndefined();
  expect(fs.readFileSync(database, "utf8")).toBe("replacement");
});

it("reuses content hashes without hiding edits, new paths or removed observed files", () => {
  const { root, write, open } = fixture();
  const file = path.join(root, "plan.json");
  const observed = "dist/extra.ts";
  write("plan.json", "1".repeat(300000));
  write(observed, "export const extra = 1;");
  const original = fs.statSync(file);
  const session = open(true);
  const memo = { fileDigests: session.fileDigests, ignoredPaths: new Map<string, boolean>() };
  const fingerprint = () => workspaceInputFingerprint(root, [observed], null, memo);
  const before = fingerprint();
  expect(before).toBe(workspaceInputFingerprint(root, [observed]));
  write("plan.json", "2".repeat(300000));
  fs.utimesSync(file, original.atime, original.mtime);
  expect(fingerprint()).not.toBe(before);
  expect(session.freshness()).toBe("stale-inputs");
  write("plan.json", "1".repeat(300000));
  expect(fingerprint()).toBe(before);
  write("new/untracked.ts", "export {};");
  expect(fingerprint()).not.toBe(before);
  fs.rmSync(path.join(root, "new"), { recursive: true });
  expect(fingerprint()).toBe(before);
  fs.unlinkSync(path.join(root, observed));
  expect(fingerprint()).not.toBe(before);
});

it("discards a changed generation even if the source size and mtime were restored", () => {
  const { root, write, open } = fixture();
  const file = path.join(root, "entry.js");
  const original = fs.statSync(file);
  const first = open(true);
  first.put("test", first.snapshot, "outdated");
  write("entry.js", "export const entry = 2;");
  fs.utimesSync(file, original.atime, original.mtime);
  expect(first.commit()).toBe(false);
  const next = open(true);
  expect(next.snapshot).not.toBe(first.snapshot);
  expect(next.get("test", first.snapshot)).toBeUndefined();
  write("dist/generated.d.ts", "export declare const entry: number;");
  expect(open(true).snapshot).not.toBe(next.snapshot);
  fs.rmSync(path.join(root, "dist"), { recursive: true });
  expect(open(true).snapshot).toBe(next.snapshot);
  write("node_modules/example/lib.d.ts", "export declare const item: number;");
  expect(open(true).installation).not.toBe(next.installation);
});

it("keeps a watcher on committed results while competing checks lose their source generation", () => {
  const { write, open } = fixture();
  const watcher = open(true);
  const cancelled = open(true);
  const obsolete = open(true);
  const key = watcher.snapshot;
  watcher.put("test", key, "original");
  expect(watcher.commit()).toBe(true);
  cancelled.put("test", key, "cancelled");
  obsolete.put("test", key, "obsolete");
  expect(cancelled.commit(false)).toBe(true);
  expect(watcher.get("test", key)).toBe("original");
  write("entry.js", "export const entry = 2;");
  expect(obsolete.commit()).toBe(false);
  const current = open(true);
  current.put("test", current.snapshot, "current");
  expect(watcher.get("test", current.snapshot)).toBeUndefined();
  expect(current.commit()).toBe(true);
  expect(watcher.get("test", current.snapshot)).toBe("current");
  write("entry.js", "export const entry = 1;");
  expect(cancelled.commit()).toBe(true);
  expect(obsolete.commit()).toBe(true);
  expect(watcher.get("test", key)).toBe("original");
});

it("retains independent cache freshness causes without recording input values", () => {
  const { root, write, open } = fixture();
  vi.stubEnv("MONOATLAS_CACHE_DYNAMIC", "repository");
  vi.stubEnv("MONOATLAS_FRESHNESS_TEST_SECRET", "before-secret");
  const cache = open(true);
  const observed = path.join(root, "outside-observation");
  cache.observeFile(observed, false);
  write("outside-observation", "private file contents");
  vi.stubEnv("MONOATLAS_FRESHNESS_TEST_SECRET", "after-secret");
  expect(cache.commit()).toBe(false);
  expect(cache.stats.freshnessCauses).toEqual(expect.arrayContaining(["observed-dependency", "dynamic-input"]));
  expect(JSON.stringify(cache.stats)).not.toContain("secret");
  expect(JSON.stringify(cache.stats)).not.toContain("private file contents");
});

it("reports uninspectable observed scripts as unknown rather than changed", () => {
  const { root, write, open } = fixture();
  write("observed-script", "contents");
  const cache = open(true);
  cache.observeScript(path.join(root, "observed-script"), "previous-fingerprint");
  fs.unlinkSync(path.join(root, "observed-script"));
  expect(cache.freshness()).toBe("unknown");
  expect(cache.stats.freshnessCauses).toContain("cache-verification");
});

it("reports stale and unknown freshness separately from storage availability", () => {
  const { root, write, open } = fixture();
  const cache = open(true);
  write("entry.js", "export const entry = 2;");
  expect(cache.freshness()).toBe("stale-inputs");
  expect(cache.commit()).toBe(false);
  const current = open(true);
  fs.rmSync(root, { recursive: true, force: true });
  expect(current.freshness()).toBe("unknown");
});

it("shares inventory across queries and checks while tracking asset paths and provider inputs separately", () => {
  const { root, write, open } = fixture();
  write("release/app.bin", "first");
  const query = open();
  query.put("inventory", query.inventorySnapshot, "shared");
  expect(query.commit()).toBe(true);
  const check = open(true);
  expect(check.get("inventory", check.inventorySnapshot)).toBe("shared");
  write("release/app.bin", "other");
  expect(open().snapshot).toBe(query.snapshot);
  expect(check.commit()).toBe(false);
  expect(open(true).snapshot).not.toBe(check.snapshot);
  write("release/new.bin", "");
  expect(open().snapshot).not.toBe(query.snapshot);
  fs.unlinkSync(path.join(root, "release/new.bin"));
  expect(open().snapshot).toBe(query.snapshot);
  write("entry.js", "export const entry = 2;");
  expect(open().snapshot).not.toBe(query.snapshot);
});

it("reuses semantic projects across unrelated edits and rechecks missing and resolved dependencies", () => {
  const { root, write, open } = fixture();
  write("tsconfig.json", JSON.stringify({ compilerOptions: { types: [], skipLibCheck: true, module: "NodeNext" },
    files: ["use.ts", "types.d.ts"] }));
  write("types.d.ts", 'declare module "zod" { export type output<T> = T; }');
  write("use.ts", 'import type { Payload } from "./payload.js"; export type Data = import("zod").output<Payload>;');
  write("payload.d.ts", "export interface Payload { name: string }");
  const projects = [{ path: "tsconfig.json", fileNames: ["use.ts", "types.d.ts"].map((file) => path.join(root, file)) }];
  const inspect = () => {
    const cache = open(true);
    const result = observeSemanticPortTypes(root, projects, cache);
    expect(result.current()).toBe(true);
    expect(cache.commit()).toBe(true);
    return { result, writes: cache.stats.writes["semantic-project"] ?? 0 };
  };
  const first = inspect();
  expect(first.writes).toBe(1);
  expect(first.result.paths).toContain(path.join(root, "payload.d.ts"));
  write("entry.js", "export const entry = 3;");
  const warm = inspect();
  expect(warm.writes).toBe(0);
  expect(warm.result.types).toEqual(first.result.types);
  expect(warm.result.paths).toEqual(first.result.paths);
  write("payload.ts", "export interface Payload { id: string }");
  expect(warm.result.current()).toBe(false);
  const redirected = inspect();
  expect(redirected.writes).toBe(1);
  expect(redirected.result.types).toEqual(observeSemanticPortTypes(root, projects).types);
  expect(redirected.result.paths).toContain(path.join(root, "payload.ts"));
  write("payload.ts", "export interface Payload { id: number }");
  expect(redirected.result.current()).toBe(false);
  expect(inspect().result.fingerprint).not.toBe(redirected.result.fingerprint);
});

it("reuses graph rows after an observed script edit while retaining path and helper probes", () => {
  const { root, write, open } = fixture();
  const entry = path.join(root, "entry.js");
  write("entry.js", "import './helper.custom';");
  write("helper.custom", "export const test = true;");
  const cache = open();
  collectTestingInventory({ root, filePaths: ["entry.js"], observeScript: cache.observeScript });
  cache.observeFile(entry, true);
  cache.observeFile(path.join(root, "node_modules", "optional.js"), false);
  const kinds = ["resolutions", "graph-parts", "context-parts"];
  for (const kind of kinds) cache.put(kind, cache.layout, "prior");
  expect(cache.commit()).toBe(true);
  write("entry.js", "import './helper.custom'; export const answer = 42;");
  const edited = open();
  collectTestingInventory({ root, filePaths: ["entry.js"], observeScript: edited.observeScript });
  for (const kind of kinds) expect(edited.get(kind, edited.layout)).toBe("prior");
  expect(edited.freshness()).toBe("current");
  write("node_modules/optional.js", "export {};");
  expect(edited.freshness()).toBe("stale-inputs");
  const redirected = open();
  for (const kind of kinds) expect(redirected.get(kind, redirected.layout)).toBeUndefined();
  fs.unlinkSync(path.join(root, "node_modules", "optional.js"));
  write("helper.custom", "export const test = false;");
  const changedHelper = open();
  for (const kind of kinds) expect(changedHelper.get(kind, changedHelper.layout)).toBeUndefined();
});

it("validates unusual test helper imports before reusing inventory or derived indexes", () => {
  const { root, write, open } = fixture();
  write("entry.js", "import { test } from './helper.custom'; test('one', () => {});");
  write("helper.custom", "export { test } from 'vitest';");
  const cache = open();
  collectTestingInventory({ root, filePaths: ["entry.js"], observeScript: cache.observeScript });
  cache.put("inventory", cache.inventorySnapshot, "first");
  cache.put("context-index", "index", "first");
  expect(cache.commit()).toBe(true);
  const hit = open();
  expect(hit.get("inventory", hit.inventorySnapshot)).toBe("first");
  hit.put("context-index", "derived", "second");
  expect(hit.commit()).toBe(true);
  write("helper.custom", "export const test = () => {};");
  const next = open();
  expect(next.get("inventory", next.inventorySnapshot)).toBeUndefined();
  expect(next.get("context-index", "index")).toBeUndefined();
  expect(next.get("context-index", "derived")).toBeUndefined();
});

it("ignores transient browser traces in linked dependencies while observing published types", () => {
  const { root, open } = fixture();
  const linked = fixture();
  linked.write("package.json", "{}");
  linked.write("test-results/.last-run.json", "{}");
  fs.mkdirSync(path.join(root, "node_modules"));
  fs.symlinkSync(linked.root, path.join(root, "node_modules", "web"), "junction");
  const original = open(true);
  linked.write("test-results/.playwright-artifacts-0/traces/trace.network", "data");
  linked.write("test-results/scenario/screenshot.png", "data");
  expect(original.commit()).toBe(true);
  linked.write("dist/index.d.ts", "export type Changed = true;");
  expect(original.commit()).toBe(false);
});

it("invalidates both missing and newly redirected resolution targets", () => {
  const { root, write, open } = fixture();
  const manifest = path.join(root, "node_modules/example/package.json");
  const first = open();
  first.observeFile(manifest, false);
  first.put("context-index", "index", "unresolved");
  expect(first.commit()).toBe(true);
  write("one/package.json", "{}");
  write("two/package.json", "{}");
  fs.mkdirSync(path.dirname(path.dirname(manifest)));
  const link = path.dirname(manifest);
  fs.symlinkSync(path.join(root, "one"), link, "junction");
  const second = open();
  expect(second.get("context-index", "index")).toBeUndefined();
  second.observeFile(manifest, true);
  second.put("context-index", "index", "resolved");
  expect(second.commit()).toBe(true);
  expect(open().get("context-index", "index")).toBe("resolved");
  fs.unlinkSync(link);
  fs.symlinkSync(path.join(root, "two"), link, "junction");
  expect(open().get("context-index", "index")).toBeUndefined();
});

it("bypasses disabled, corrupt and redirected local database files", () => {
  const { root, write, tryOpen, database } = fixture();
  vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
  expect(tryOpen()).toBeNull();
  expect(fs.existsSync(database)).toBe(false);
  vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", undefined);
  write(".monoatlas/.cache/analysis.sqlite", "corrupt");
  expect(tryOpen()).toBeNull();
  fs.unlinkSync(database);
  fs.symlinkSync(path.join(root, "entry.js"), database);
  expect(tryOpen()).toBeNull();
  expect(fs.readFileSync(database, "utf8")).toBe("export const entry = 1;");
});

it("only narrows environment inputs when a repository explicitly declares them", () => {
  const { write, open } = fixture();
  vi.stubEnv("MONOATLAS_CACHE_DYNAMIC", undefined);
  expect(open(true).dynamicInputs).toBeNull();
  write(".monoatlas/package.json", JSON.stringify({ monoatlasCacheInputs: "repository" }));
  const full = open(true).dynamicInputs;
  vi.stubEnv("FIXTURE_SESSION", "a");
  expect(open(true).dynamicInputs).not.toBe(full);
  write(".monoatlas/package.json", JSON.stringify({
    monoatlasCacheInputs: "repository", monoatlasCacheEnvironment: ["FIXTURE_OPTION"],
  }));
  const selected = open(true).dynamicInputs;
  vi.stubEnv("FIXTURE_SESSION", "b");
  expect(open(true).dynamicInputs).toBe(selected);
  vi.stubEnv("FIXTURE_OPTION", "enabled");
  expect(open(true).dynamicInputs).not.toBe(selected);
});

it("replays full check evidence including unknowns and invalidates on policy and source changes", async () => {
  const { root, write } = fixture();
  linkConsumerTypeScript(root);
  const config = explicitFixtureConfig({ applications: {}, typescript: { projects: [], lintProject: null },
    tools: { eslint: { enabled: false }, typecheck: { enabled: false, projects: [] }, knip: { enabled: false } } });
  write(".monoatlas/config.yaml", JSON.stringify(config));
  write(".gitignore", "!**/application/ports/out/\n!**/infrastructure/adapters/out/\n");
  write("helper.js", "export const helper = true;");
  write("entry.js", "import './helper.js';\nexport const run = name => import(name);");
  const run = () => analyzeRepository({ root });
  const cold = await run();
  expect(cold.errors).toEqual([]);
  expect(cold.unknown).not.toHaveLength(0);
  const events: { type: string; workId?: string }[] = [];
  const records: { attempts: readonly { disposition: string }[] }[] = [];
  const warm = await analyzeRepository({ root, onRunEvent: (event) => events.push(event),
    onRunRecord: (record) => records.push(record) });
  const hits = events.filter(({ type }) => type === "CACHE_HIT");
  expect(hits.length).toBeGreaterThan(0);
  for (const { workId } of hits) {
    expect(events.some((event) => event.workId === workId && event.type === "ATTEMPT_STARTED")).toBe(false);
  }
  expect(records[0].attempts.filter(({ disposition }) => disposition === "cached")).toHaveLength(hits.length);
  expect(warm.performance).toHaveProperty("cache.hits");
  expect(warm.performance).toMatchObject({ cache: { hits: { inventory: 1, graph: 1, servers: 1, "tools:packages": 1 } } });
  expect(warm.evidenceFingerprint).toBe(cold.evidenceFingerprint);
  expect(warm.execution).toEqual(cold.execution);
  expect(warm.coverage).toEqual(cold.coverage);
  config.tooling.rules["QUALITY-001"] = { enabled: false, severity: null, options: {}, exceptions: [] };
  write(".monoatlas/config.yaml", JSON.stringify(config));
  const controlled = await run();
  expect(controlled.performance).toHaveProperty("cache.misses.graph", 1);
  expect(controlled.evidenceFingerprint).not.toBe(cold.evidenceFingerprint);
  write("entry.js", "import './helper.js';\nexport const run = () => 1;");
  const edited = await run();
  expect(edited.performance).toHaveProperty("cache.hits.resolutions", 1);
  expect(edited.performance).toHaveProperty("cache.hits.graph-parts", 1);
  expect(edited.unknown).toEqual([]);
  vi.stubEnv("MONOATLAS_ANALYSIS_CACHE", "off");
  expect((await run()).evidenceFingerprint).toBe(edited.evidenceFingerprint);
});
