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

import { createImportFactsCache, importFactsCacheSchema } from "../../../src/infrastructure/repository/import-facts-cache.js";

const roots = [];
function makeDirectory(prefix) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(directory);
  return directory;
}

afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

const input = { relativePath: "src/main.ts", scriptKind: 3, source: "import './target.js';\n" };
const facts = [{ specifier: "./target.js", form: "import", kind: "value", line: 1, column: 1 }];
const unknownFacts = [{ specifier: null, form: "dynamic-import", kind: "value", line: 1, column: 1, code: "import(getModuleName())",
  unknown: "Computed module specifier is outside static recognition." }];
const options = (root, cacheDirectory) => ({ root, cacheDirectory, recognizerDigest: "recognizer-a", typescriptVersion: "5.9.3" });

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

  it("reuses validated memory facts and invalidates changed recognizer or TypeScript identities", () => {
    const root = makeDirectory("monoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("monoatlas-cache-external-"), "facts");
    const initial = createImportFactsCache(options(root, cacheDirectory));
    const cacheInput = { ...input, relativePath: "versioned/file.ts" };
    const { key } = initial.get(cacheInput);
    initial.set(key, facts);
    const filename = path.join(cacheDirectory, `${key}.json`);
    const entry = JSON.parse(fs.readFileSync(filename, "utf8"));
    entry.schema = importFactsCacheSchema + 1;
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
