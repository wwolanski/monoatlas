/*
 * @scenario-id monoatlas-analyzer-repository-import-facts-cache
 * @targets package:analyzer
 * @scenario returns identical facts on a cold write and warm read
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: returns identical facts on a cold write and warm read
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseFixtureJson } from "#tests/support/fixture-json.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { createResolverContext } from "../../../src/features/repository/application/resolver-context.js";
import { observeWorkspaceImports } from "../../../src/features/repository/composition/operations/workspace.js";
import { discoverWorkspaceInventory } from "../../../src/features/repository/composition/operations/workspace.js";
import { fileFactsCacheSchema } from "../../../src/features/repository/infrastructure/observation/file-facts-cache.js";
import { createImportFactsCache } from "../../../src/features/repository/infrastructure/observation/import-facts-cache.js";

const roots: string[] = [];
function makeDirectory(prefix: string) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(directory);
  return directory;
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const input = { relativePath: "src/main.ts", scriptKind: 3, source: "import './target.js';\n" };
const facts: Parameters<ReturnType<typeof createImportFactsCache>["set"]>[1] = { imports: [{ specifier: "./target.js", form: "import", kind: "value", importedNames: [], line: 1, column: 1 }], declarations: [] };
const unknownFacts: typeof facts = { imports: [{ specifier: null, form: "dynamic-import", kind: "value", line: 1, column: 1, code: "import(getModuleName())",
  importedNames: null, unknown: "Computed module specifier is outside static recognition." }], declarations: [] };
const options = (root: string, cacheDirectory: string) => ({ root, cacheDirectory, recognizerDigest: "recognizer-a", typescriptVersion: "5.9.3" });

describe("opt-in parsed import facts cache", () => {
  it("returns identical facts on a cold write and warm read", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const coldCache = createImportFactsCache(options(root, cacheDirectory));
    const cold = coldCache.get(input);
    expect(cold.facts).toBeNull();
    coldCache.set(cold.key, facts);
    expect(coldCache.stats).toMatchObject({ kind: "import-syntax", misses: 1, writes: 1 });

    const warmCache = createImportFactsCache(options(root, cacheDirectory));
    expect(warmCache.get(input).facts).toEqual(facts);
    expect(warmCache.stats).toMatchObject({ hits: 1, memoryHits: 1, misses: 0, writes: 0, ignored: 0 });
  });

  it("caches syntactically valid facts whose imports need dynamic resolution", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const first = createImportFactsCache(options(root, cacheDirectory));
    const dynamicInput = { ...input, source: "import(getModuleName());\n" };
    const { key } = first.get(dynamicInput);
    first.set(key, unknownFacts);

    expect(createImportFactsCache(options(root, cacheDirectory)).get(dynamicInput).facts)
      .toEqual(unknownFacts);
  });

  it("retains exported factory summaries for files with no imports", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const source = "export function createAdapter() { return { save() {} }; }\n";
    const first = createImportFactsCache(options(root, cacheDirectory));
    const miss = first.get({ ...input, source });
    first.set(miss.key, { imports: [], declarations: [{ exported: "createAdapter", line: 1, creates: true }] });

    expect(createImportFactsCache(options(root, cacheDirectory)).get({ ...input, source }).facts)
      .toEqual({ imports: [], declarations: [{ exported: "createAdapter", line: 1, creates: true }] });
  });

  it("round-trips every parser import shape and preserves the observed graph on a warm read", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const declarationConfig = repositoryModelConfig({ apps: [], servers: [{ id: "api", workspaceId: "api", root: "services/api", units: [] }],
      packages: [], unmanaged: [] });
    const config = Object.assign(declarationConfig, { model: resolveRepositoryModel(declarationConfig) });
    fs.mkdirSync(path.join(root, "services/api/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "cache-fixture", private: true, type: "module",
      workspaces: ["services/*"] }));
    fs.writeFileSync(path.join(root, "services/api/package.json"), JSON.stringify({ name: "@cache/api", version: "1.0.0" }));
    fs.writeFileSync(path.join(root, "services/api/src/target.js"), "export const value = 1;\nexport function createAdapter() { return { save() {} }; }\n");
    fs.writeFileSync(path.join(root, "services/api/src/main.ts"), [
      'import { value as importedValue } from "./target.js";',
      'import { createAdapter } from "./target.js";',
      'import * as targetNamespace from "./target.js";',
      'const first = targetNamespace.value; export const copied = first;',
      'import "./target.js";',
      'import type { Value } from "./target.js";',
      'import { type Value as InlineValue } from "./target.js";',
      'export { value as reexportedValue } from "./target.js";',
      'export * from "./target.js";',
      'export { type Value as InlineValue } from "./target.js";',
      'import("./target.js");',
      'import(loadModuleName());',
      'require("./target.js");',
      'require(loadModuleName());',
      'import target = require("./target.js");',
      'type ImportedType = import("./target.js").Value;',
      'const modules = import.meta.glob("./*.js", { eager: true, import: "default" });',
      'const unknownModules = import.meta.glob(loadGlobPattern(), { import: "default" });',
      'void [importedValue, createAdapter, modules];',
    ].join("\n"));
    const observe = () => observeWorkspaceImports({ root, config, inventory: discoverWorkspaceInventory({ root, config }),
      projects: [], resolverContext: createResolverContext(), cacheDirectory });

    const cold = observe();
    const warm = observe();
    const withoutCacheStats = (graph: ReturnType<typeof observe>) => ({ ...graph, cache: undefined });
    expect(cold.errors).toEqual([]);
    expect(warm.cache!.hits).toBeGreaterThan(0);
    expect(withoutCacheStats(warm)).toEqual(withoutCacheStats(cold));
    expect(warm.edges).toContainEqual(expect.objectContaining({
      form: "import", forwarded: [expect.objectContaining({ imported: "value", exported: "copied", line: 4 })],
    }));
    expect(warm.edges.find(edge => edge.path.endsWith("/main.ts") && edge.importedNames?.includes("createAdapter")))
      .toMatchObject({ targetDeclarations: [{ exported: "createAdapter", creates: true }] });
    expect(cold.edges.map(({ form }) => form)).toEqual(expect.arrayContaining([
      "import", "re-export", "dynamic-import", "require", "vite-glob",
    ]));
    expect(cold.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "import(loadModuleName())" }),
      expect.objectContaining({ code: "require(loadModuleName())" }),
      expect.objectContaining({ reason: expect.stringContaining("Vite glob patterns") }),
    ]));

    fs.writeFileSync(path.join(root, "services/api/src/target.js"), "export const value = 1;\nexport function createAdapter(adapter) { return adapter; }\n");
    const changedTarget = observe();
    expect(changedTarget.edges.find(edge => edge.path.endsWith("/main.ts") && edge.importedNames?.includes("createAdapter")))
      .toMatchObject({ targetDeclarations: [{ exported: "createAdapter", parameter: 0 }] });
  });

  it("reuses parsed facts in memory when the disk cache is disabled", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const memoryOptions = { root, recognizerDigest: "recognizer-a", typescriptVersion: "5.9.3" };
    const first = createImportFactsCache(memoryOptions);
    const cold = first.get({ ...input, relativePath: "memory-only/main.ts" });
    first.set(cold.key, facts);

    const warm = createImportFactsCache(memoryOptions);
    expect(warm.get({ ...input, relativePath: "memory-only/main.ts" }).facts).toEqual(facts);
    expect(warm.stats).toMatchObject({ hits: 1, memoryHits: 1, misses: 0, writes: 0 });
  });

  it("treats corrupted entries as misses and replaces them atomically", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const first = createImportFactsCache(options(root, cacheDirectory));
    const cacheInput = { ...input, relativePath: "corrupted/file.ts" };
    const { key } = first.get(cacheInput);
    fs.mkdirSync(cacheDirectory, { recursive: true });
    fs.writeFileSync(path.join(cacheDirectory, `${key}.json`), "{truncated");

    const recovered = createImportFactsCache(options(root, cacheDirectory));
    const miss = recovered.get(cacheInput);
    expect(miss.facts).toBeNull();
    expect(recovered.stats).toMatchObject({ misses: 1, ignored: 1 });
    recovered.set(miss.key, facts);
    expect(createImportFactsCache(options(root, cacheDirectory)).get(cacheInput).facts).toEqual(facts);
  });

  it("rejects well-formed cache entries containing facts outside the parser contract", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const cache = createImportFactsCache(options(root, cacheDirectory));
    const cacheInput = { ...input, relativePath: "invalid-facts/file.ts" };
    const { key } = cache.get(cacheInput);
    fs.mkdirSync(cacheDirectory, { recursive: true });
    fs.writeFileSync(path.join(cacheDirectory, `${key}.json`), JSON.stringify({ schema: fileFactsCacheSchema, key,
      facts: { imports: [{ ...facts.imports[0], importedNames: ["value"], unrecognized: true }], declarations: [] }, integrity: "invalid" }));

    const recovered = createImportFactsCache(options(root, cacheDirectory));
    expect(recovered.get(cacheInput).facts).toBeNull();
    expect(recovered.stats).toMatchObject({ misses: 1, ignored: 1 });
  });

  it("reuses validated memory facts and invalidates changed recognizer or TypeScript identities", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const initial = createImportFactsCache(options(root, cacheDirectory));
    const cacheInput = { ...input, relativePath: "versioned/file.ts" };
    const { key } = initial.get(cacheInput);
    initial.set(key, facts);
    const filename = path.join(cacheDirectory, `${key}.json`);
    const entry = parseFixtureJson(fs.readFileSync(filename, "utf8"));
    entry.schema = fileFactsCacheSchema + 1;
    fs.writeFileSync(filename, JSON.stringify(entry));
    expect(createImportFactsCache(options(root, cacheDirectory)).get(cacheInput).facts).toEqual(facts);
    expect(createImportFactsCache({ ...options(root, cacheDirectory), recognizerDigest: "recognizer-b" }).get(cacheInput).facts).toBeNull();
    expect(createImportFactsCache({ ...options(root, cacheDirectory), typescriptVersion: "5.10.0" }).get(cacheInput).facts).toBeNull();
  });

  it("rejects repository-internal cache directories", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    expect(() => createImportFactsCache(options(root, path.join(root, ".monoatlas", "cache"))))
      .toThrow(/outside the repository/);
    expect(() => createImportFactsCache(options(root, "relative-cache")))
      .toThrow(/must be absolute/);
  });
});
