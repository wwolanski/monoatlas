import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type {
  ContextSourceCache,
  ContextSourceFile,
  ContextSourcesRequest,
} from "#src/features/inspection/application/ports/out/types/inspection-port.js";
import { observeAgentContextSources } from "#src/features/inspection/infrastructure/adapters/out/agent-context-adapter.js";

type Observation = ReturnType<typeof observeAgentContextSources>;
type Resolver = ContextSourcesRequest["resolve"];

interface AnalysisCache extends ContextSourceCache {
  snapshot: string;
  readonly entries: Map<string, unknown>;
  readonly stats: {
    readonly hits: Record<string, number>;
    readonly misses: Record<string, number>;
    readonly writes: Record<string, number>;
  };
  get(namespace: string, key: string): unknown;
  put(namespace: string, key: string, value: unknown): void;
}

interface ObserveOptions {
  readonly files?: readonly ContextSourceFile[];
  readonly resolve?: Resolver;
  readonly cache?: ContextSourceCache | null;
  readonly projects?: ContextSourcesRequest["projects"];
}

const roots: string[] = [];

function repository(files: Readonly<Record<string, string>>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-agent-context-"));
  roots.push(root);
  for (const [filename, source] of Object.entries(files)) {
    const absolute = path.join(root, filename);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, source);
  }
  return root;
}

function observe(root: string, target: string | null = null, symbol: string | null = null,
  testPaths: NonNullable<ContextSourcesRequest["tests"]> = [], options: ObserveOptions = {}): Observation {
  const sourceFiles: ContextSourceFile[] = [];
  const visit = (directory: string): void => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (/\.[cm]?[jt]sx?$/i.test(entry.name)) sourceFiles.push({ path: path.relative(root, absolute).split(path.sep).join("/"), host: "node" });
    }
  };
  visit(root);
  const defaultResolver: Resolver = ({ path: importer, specifier }) => {
    const base = path.resolve(root, path.dirname(importer), specifier);
    const withoutJsSuffix = base.replace(/\.js$/, "");
    const candidates = [base, withoutJsSuffix, ...[".ts", ".tsx", ".js", ".mjs"].map((extension) => `${withoutJsSuffix}${extension}`), ...["index.ts", "index.js"].map((entry) => path.join(withoutJsSuffix, entry))];
    const targetPath = candidates.find((candidate) => fs.existsSync(candidate));
    return targetPath ? { status: "resolved", target: targetPath } : { status: "unresolved" };
  };
  return observeAgentContextSources({ root, target, symbol, files: options.files ?? sourceFiles,
    resolve: options.resolve ?? defaultResolver, tests: testPaths, cache: options.cache, projects: options.projects });
}

function analysisCache(snapshot = "snapshot-1"): AnalysisCache {
  const entries = new Map<string, unknown>();
  const stats: AnalysisCache["stats"] = { hits: {}, misses: {}, writes: {} };
  const count = (group: Record<string, number>, kind: string): void => { group[kind] = (group[kind] ?? 0) + 1; };
  return {
    entries,
    stats,
    snapshot,
    get(kind: string, key: string): unknown {
      const composite = `${kind}\0${key}`;
      if (entries.has(composite)) {
        count(stats.hits, kind);
        return entries.get(composite);
      }
      count(stats.misses, kind);
      return undefined;
    },
    put(kind: string, key: string, value: unknown): void {
      entries.set(`${kind}\0${key}`, value);
      count(stats.writes, kind);
    },
  };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("observeAgentContextSources", () => {
  it("indexes a TypeScript implementation once with its signatures and tracks only its consumers", () => {
    const file = "src/parser.ts";
    const first = "export function parse<T>(item: T): T;";
    const second = "export function parse<T>(item: T, strict: boolean): T;";
    const root = repository({
      [file]: [first, "/** Additional mode. */", second, "export function parse<T>(item: T, strict = false) { return item; }",
        "export const unrelated = 1;"].join("\n"),
      "src/index.ts": "export { parse as read } from './parser.js';",
      "src/use.ts": "import { read } from './index.js';",
      "src/other.ts": "import { unrelated } from './parser.js';",
    });
    const cache = analysisCache();
    const result = observe(root, null, "parse", [], { cache });
    expect(result.declarations).toMatchObject([{
      name: "parse", path: file, line: 4, column: 17, kind: "function", exported: true,
      overloads: [{ signature: first, line: 1, column: 17 }, { signature: second, line: 3, column: 17 }],
    }]);
    expect(result.importers.map(({ path }) => path).sort()).toEqual(["src/index.ts", "src/use.ts"]);
    expect(observe(root, file, "parse", [], { cache })).toEqual(result);
    expect(observe(root, file, null, [], { cache }).declarations.map(({ line }) => line)).toEqual([4, 5]);
    expect(cache.stats.hits["context-index"]).toBe(2);
  });

  it("keeps overloads local to their file and statement list, including namespace members", () => {
    const root = repository({
      "a.mts": [
        "export namespace First {",
        "  export function read(x: number): number;",
        "  export function read(x: number) { return x; }",
        "}",
        "export namespace Second { export function read() {} }",
      ].join("\n"),
      "b.ts": "export function read() {}",
    });
    const matches = observe(root, null, "read").declarations;
    expect(matches.map(({ qualifiedName, line }) => [qualifiedName, line])).toEqual([
      ["First.read", 3], ["Second.read", 5], ["read", 1],
    ]);
    expect(observe(root, "a.mts", "First.read").declarations).toMatchObject([
      { line: 3, overloads: [{ line: 2 }] },
    ]);
    expect(observe(root, "b.ts", "read").declarations[0]).not.toHaveProperty("overloads");
  });

  it.each([
    ["ambient.d.ts", "export function read(x: number): number;\nexport function read(x: string): string;"],
    ["ambient.ts", "declare function read(): void;\nfunction read() {}"],
    ["separate.ts", "function read(): void;\nconst other = 1;\nfunction read() {}"],
    ["blocks.ts", "{ function read(): void; }\n{ function read() {} }"],
    ["bodies.ts", "function read() {}\nfunction read() {}"],
    ["exports.ts", "export function read(): void;\nfunction read() {}"],
  ])("does not invent an overload implementation for %s", (file, source) => {
    const result = observe(repository({ [file]: source }), null, "read");
    expect(result.declarations).toHaveLength(2);
    expect(result.declarations.every(({ overloads }) => overloads === undefined)).toBe(true);
  });

  it("finds a package port declared by a module-level JSDoc typedef by its exact name", () => {
    const file = "packages/core/src/application/ports/out/storage-port.js";
    const root = repository({ [file]: "/** @typedef {{ save: () => void }} StoragePort */\nexport {};\n" });
    const result = observe(root, null, "StoragePort");
    expect(result.declarations).toMatchObject([{ name: "StoragePort", kind: "type", exported: true, path: file, line: 1 }]);
  });

  it("resolves JavaScript extension imports to TypeScript declarations and tracks the imported name", () => {
    const root = repository({
      "server/src/modules/library/application/ports/catalog-sync.types.ts": "export interface CatalogSyncStore { page(): void }\n",
      "server/src/modules/library/application/ports/catalog-sync.ts": "export type { CatalogSyncStore } from './catalog-sync.types.js';\n",
      "server/src/modules/library/application/catalog-sync-service.ts": "import type { CatalogSyncStore } from './ports/catalog-sync.js';\nexport function createCatalogSyncService(store: CatalogSyncStore) {}\n",
      "server/tests/catalog-sync-service.unit.test.ts": "import { CatalogSyncStore } from '../src/modules/library/application/ports/catalog-sync.types.js';\n",
    });

    const result = observe(root, "server/src/modules/library/application/ports/catalog-sync.types.ts", "CatalogSyncStore",
      ["server/tests/catalog-sync-service.unit.test.ts"]);

    expect(result.declarations).toEqual([expect.objectContaining({ name: "CatalogSyncStore", path: "server/src/modules/library/application/ports/catalog-sync.types.ts", line: 1, kind: "interface" })]);
    expect(result.importers).toEqual(expect.arrayContaining([expect.objectContaining({ path: "server/src/modules/library/application/catalog-sync-service.ts", importedName: "CatalogSyncStore", evidence: "named-import" })]));
    expect(result.tests).toEqual([expect.objectContaining({ path: "server/tests/catalog-sync-service.unit.test.ts", evidence: "named-import" })]);
  });

  it("keeps similarly named and module-only imports distinct from a named symbol use", () => {
    const root = repository({
      "src/port.ts": "export interface StorePort {}\nexport interface OtherPort {}\n",
      "src/consumer.ts": "import { OtherPort } from './port.js';\n",
      "src/module-consumer.ts": "import * as Ports from './port.js';\nvoid Ports;\n",
    });

    const result = observe(root, "src/port.ts", "StorePort");

    expect(result.importers).toEqual([]);
  });

  it("returns every declaration in a path query with its source location", () => {
    const root = repository({ "src/store.ts": "export interface FirstStore {}\nexport type SecondStore = string;\n" });
    const result = observe(root, "src/store.ts");
    expect(result.declarations).toEqual([
      expect.objectContaining({ name: "FirstStore", line: 1 }),
      expect.objectContaining({ name: "SecondStore", line: 2 }),
    ]);
  });

  it("restricts an exact symbol to the requested file before finding imports", () => {
    const root = repository({
      "src/first.ts": "export interface Store {}",
      "src/second.ts": "export interface Store {}",
      "src/consumer.ts": "import type { Store } from './first.js';",
    });

    expect(observe(root, "src/first.ts", "Store").importers.map(({ path }) => path)).toEqual(["src/consumer.ts"]);
    expect(observe(root, "src/consumer.ts", "Store").declarations).toEqual([]);
  });

  it("follows renamed re-exports and reports the re-export facade separately", () => {
    const root = repository({
      "src/source.ts": "export interface OriginalStore {}\n",
      "src/index.ts": "export { OriginalStore as PublicStore } from './source.js';\n",
      "src/consumer.ts": "import { PublicStore } from './index.js';\n",
    });

    const result = observe(root, "src/source.ts", "OriginalStore");

    expect(result.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/index.ts", evidence: "reexport", exportedName: "PublicStore" }),
      expect.objectContaining({ path: "src/consumer.ts", evidence: "named-import", importedName: "PublicStore" }),
    ]));
  });

  it("follows only star re-exports that can carry the selected symbol", () => {
    const root = repository({
      "src/map.ts": "export function TacticalMap() {}\nexport default function DefaultMap() {}\n",
      "src/facade.ts": "export * from './map.js';\n",
      "src/consumer.ts": "import { TacticalMap as MapView } from './facade.js';\n",
      "src/community.ts": "export function CommunityMap() {}\n",
      "src/admin-contracts.ts": "export * from './community.js';\n",
      "src/default-facade.ts": "export * from './map.js';\n",
      "src/cycle-a.ts": "export * from './cycle-b.js';\n",
      "src/cycle-b.ts": "export * from './cycle-a.js';\nexport { TacticalMap } from './map.js';\n",
      "src/cycle-consumer.ts": "import { TacticalMap } from './cycle-a.js';\n",
    });

    const result = observe(root, "src/map.ts", "TacticalMap");

    expect(result.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/facade.ts", evidence: "reexport", kind: "star-reexport" }),
      expect.objectContaining({ path: "src/consumer.ts", evidence: "named-import", importedName: "TacticalMap" }),
      expect.objectContaining({ path: "src/cycle-b.ts", evidence: "reexport" }),
      expect.objectContaining({ path: "src/cycle-a.ts", evidence: "reexport", kind: "star-reexport" }),
      expect.objectContaining({ path: "src/cycle-consumer.ts", evidence: "named-import" }),
    ]));
    expect(result.importers.map(({ path }) => path)).not.toContain("src/admin-contracts.ts");
    expect(observe(root, "src/map.ts", "DefaultMap").importers.map(({ path }) => path))
      .not.toContain("src/default-facade.ts");
  });

  it("maps default imports and namespace member accesses to their declarations", () => {
    const root = repository({
      "src/model.ts": "export default class MainModel {}\nexport namespace Models { export interface Item {} }\n",
      "src/consumer.ts": "import MainModel, * as Model from './model.js';\nvoid Model.Models.Item;\n",
    });

    const defaultResult = observe(root, "src/model.ts", "MainModel");
    const qualifiedResult = observe(root, "src/model.ts", "Models.Item");

    expect(defaultResult.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", kind: "default-import", importedName: "default" }),
    ]));
    expect(qualifiedResult.declarations).toEqual([expect.objectContaining({ qualifiedName: "Models.Item", exported: true })]);
    expect(qualifiedResult.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", kind: "namespace-import", evidence: "namespace-member-access" }),
    ]));
  });

  it("follows an imported binding through a separate default export into a namespace type reference", () => {
    const root = repository({
      "src/model.ts": "export class Store {}",
      "src/index.ts": "import { Store as Local } from './model.js'; export default Local;",
      "src/use.ts": "import type * as Types from './index.js'; type Value = Types.default;",
    });
    expect(observe(root, "src/model.ts", "Store").importers).toContainEqual(expect.objectContaining({
      path: "src/use.ts", evidence: "namespace-member-access",
    }));
  });

  it("does not treat an unused namespace import as a reference to every symbol in the file", () => {
    const root = repository({
      "src/model.ts": "export interface Store {}\nexport interface Other {}\n",
      "src/consumer.ts": "import * as Model from './model.js';\nvoid Model;\n",
    });

    const result = observe(root, "src/model.ts", "Store");

    expect(result.importers).toEqual([]);
  });

  it("includes side-effect imports for a path query and keeps private declarations unsupported", () => {
    const root = repository({
      "src/setup.ts": "initialize();\n",
      "src/consumer.ts": "import './setup.js';\n",
      "src/private.ts": "interface InternalStore {}\n",
      "src/private-consumer.ts": "import { InternalStore } from './private.js';\n",
    });

    const pathResult = observe(root, "src/setup.ts");
    const privateResult = observe(root, "src/private.ts", "InternalStore");

    expect(pathResult.importers).toEqual([expect.objectContaining({ path: "src/consumer.ts", evidence: "side-effect-import" })]);
    expect(privateResult.importers).toEqual([]);
    expect(privateResult.limitations).toEqual(expect.arrayContaining([expect.objectContaining({ code: "private-declaration" })]));
  });

  it("retains known source targets when a host artifact is missing and observes each inventory host", () => {
    const root = repository({
      "src/store.ts": "export interface Store {}\n",
      "src/consumer.ts": "import type { Store } from './store.js';\n",
    });
    const files: ContextSourceFile[] = [
      { path: "src/store.ts", hosts: ["browser"] },
      { path: "src/consumer.ts", hosts: ["browser", "node"] },
    ];
    const hosts: string[] = [];
    const resolve: Resolver = ({ path: importer, host }) => {
      hosts.push(host);
      if (importer === "src/consumer.ts") return {
        status: "missing-artifact",
        target: "src/dist/store.d.ts",
        sourceTarget: "src/store.ts",
      };
      return { status: "resolved", target: "src/store.ts" };
    };

    const result = observeAgentContextSources({ root, target: "src/store.ts", symbol: "Store", files, resolve });

    expect(result.importers).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "src/consumer.ts", host: "browser", resolutionStatus: "missing-artifact" }),
      expect.objectContaining({ path: "src/consumer.ts", host: "node", resolutionStatus: "missing-artifact" }),
    ]));
    expect(hosts).toEqual(expect.arrayContaining(["browser", "node"]));
  });

  it("reuses one resolved source index across path and exact-symbol queries", () => {
    const root = repository({
      "src/store.ts": "export interface Store {}\n",
      "src/index.ts": "export { Store as PublicStore } from './store.js';\n",
      "src/consumer.ts": "import { PublicStore } from './index.js';\n",
      "tests/store.test.ts": "import { Store } from '../src/store.js';\n",
    });
    const cache = analysisCache();
    const projectResult = { projects: [], errors: [] };
    const resolverCalls: Parameters<ContextSourcesRequest["resolve"]>[0][] = [];
    const resolve: Resolver = (request) => {
      resolverCalls.push(request);
      const base = path.resolve(root, path.dirname(request.path), request.specifier);
      const target = [base, `${base.slice(0, -3)}.ts`, path.join(base, "index.ts")].find((candidate) => fs.existsSync(candidate));
      return target ? { status: "resolved", target } : { status: "unresolved" };
    };
    const pathCold = observe(root, "src/store.ts", null, ["tests/store.test.ts"], { cache, projects: projectResult, resolve });
    const symbolCold = observe(root, "src/store.ts", "Store", ["tests/store.test.ts"], { cache, projects: projectResult, resolve });
    const resolverCallCount = resolverCalls.length;
    const pathWarm = observe(root, "src/store.ts", null, ["tests/store.test.ts"], { cache, projects: projectResult, resolve });
    const symbolWarm = observe(root, "src/store.ts", "Store", ["tests/store.test.ts"], { cache, projects: projectResult, resolve });

    expect(pathCold.importers).toEqual(expect.arrayContaining([expect.objectContaining({ path: "src/index.ts" })]));
    expect(symbolCold.importers).toEqual(expect.arrayContaining([expect.objectContaining({ path: "src/consumer.ts" })]));
    expect(pathWarm).toEqual(pathCold);
    expect(symbolWarm).toEqual(symbolCold);
    expect(resolverCalls).toHaveLength(resolverCallCount);
    expect(cache.stats.writes["context-index"]).toBe(1);
    expect(cache.stats.writes["context-file"]).toBe(4);
    expect(cache.stats.hits["context-index"]).toBe(3);
  });

  it("rebuilds the index for a new snapshot while reusing unchanged per-file syntax facts", () => {
    const root = repository({
      "src/store.ts": "export interface Store {}\n",
      "src/consumer.ts": "import type { Store } from './store.js';\n",
      "src/unrelated.ts": "export function helper() {}\n",
    });
    const cache = analysisCache();
    const projectResult = { projects: [], errors: [] };
    observe(root, "src/store.ts", null, [], { cache, projects: projectResult });
    fs.appendFileSync(path.join(root, "src/store.ts"), "export interface AddedStore {}\n");
    cache.snapshot = "snapshot-2";

    const result = observe(root, "src/store.ts", null, [], { cache, projects: projectResult });

    expect(result.declarations.map(({ name }) => name)).toEqual(["Store", "AddedStore"]);
    expect(cache.stats.misses["context-index"]).toBe(2);
    expect(cache.stats.hits["context-file"]).toBe(2);
    expect(cache.stats.misses["context-file"]).toBe(4);
    expect(cache.stats.writes["context-index"]).toBe(2);
  });

  it("resolves only changed modules and removes their old consumers from the index", () => {
    const root = repository({
      "src/a.ts": "export const A = 1;",
      "src/b.ts": "import { A } from './a';",
      "src/c.ts": "import { A } from './a';",
    });
    const cache = { ...analysisCache(), layout: "stable", common: "policy",
      modules: new Map([["src/a.ts", "1"], ["src/b.ts", "2"], ["src/c.ts", "3"]]) };
    const seen: string[] = [];
    const resolve: Resolver = (request) => {
      seen.push(request.path);
      return { status: "resolved", target: path.resolve(root, "src/a.ts") };
    };
    expect(observe(root, "src/a.ts", null, [], { cache, resolve }).importers).toHaveLength(2);
    seen.length = 0;
    fs.writeFileSync(path.join(root, "src/b.ts"), "export const B = 2;");
    cache.snapshot = "second";
    cache.modules = new Map(cache.modules).set("src/b.ts", "4");
    const result = observe(root, "src/a.ts", null, [], { cache, resolve });
    expect(result.importers.map((entry) => entry.path)).toEqual(["src/c.ts"]);
    expect(seen).toEqual([]);
    expect(result).toEqual(observe(root, "src/a.ts"));
    cache.snapshot = "third";
    cache.layout = "added-source";
    observe(root, "src/a.ts", null, [], { cache, resolve });
    expect(seen).toEqual(["src/c.ts"]);
  });

  it("does not cache an index or file facts for unreadable inventoried source", () => {
    const root = repository({ "src/store.ts": "export interface Store {}\n" });
    const cache = analysisCache();
    const files: ContextSourceFile[] = [
      { path: "src/store.ts", host: "node" },
      { path: "src/missing.ts", host: "node" },
    ];

    const result = observe(root, "src/store.ts", null, [], { cache, files, projects: { projects: [], errors: [] } });

    expect(result.limitations).toEqual(expect.arrayContaining([expect.objectContaining({ code: "unresolved-import-targets" })]));
    expect(cache.stats.writes["context-index"]).toBeUndefined();
    expect(cache.stats.writes["context-file"]).toBe(1);
    expect([...cache.entries.keys()].some((key) => key.startsWith("context-index\0"))).toBe(false);
  });
});
