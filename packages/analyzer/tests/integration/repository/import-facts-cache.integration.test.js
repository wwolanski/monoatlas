/*
 * @scenario-id repoatlas-analyzer-repository-import-facts-cache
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
const options = (root, cacheDirectory) => ({ root, cacheDirectory, recognizerDigest: "recognizer-a", typescriptVersion: "5.9.3" });

describe("opt-in parsed import facts cache", () => {
  it("returns identical facts on a cold write and warm read", () => {
    const root = makeDirectory("repoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("repoatlas-cache-external-"), "facts");
    const coldCache = createImportFactsCache(options(root, cacheDirectory));
    const cold = coldCache.get(input);
    expect(cold.facts).toBeNull();
    coldCache.set(cold.key, facts);
    expect(coldCache.stats).toMatchObject({ kind: "import-syntax", misses: 1, writes: 1 });

    const warmCache = createImportFactsCache(options(root, cacheDirectory));
    expect(warmCache.get(input).facts).toEqual(facts);
    expect(warmCache.stats).toMatchObject({ hits: 1, misses: 0, writes: 0, ignored: 0 });
  });

  it("treats corrupted entries as misses and replaces them atomically", () => {
    const root = makeDirectory("repoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("repoatlas-cache-external-"), "facts");
    const first = createImportFactsCache(options(root, cacheDirectory));
    const { key } = first.get(input);
    fs.mkdirSync(cacheDirectory, { recursive: true });
    fs.writeFileSync(path.join(cacheDirectory, `${key}.json`), "{truncated");

    const recovered = createImportFactsCache(options(root, cacheDirectory));
    const miss = recovered.get(input);
    expect(miss.facts).toBeNull();
    expect(recovered.stats).toMatchObject({ misses: 1, ignored: 1 });
    recovered.set(miss.key, facts);
    expect(createImportFactsCache(options(root, cacheDirectory)).get(input).facts).toEqual(facts);
  });

  it("treats unknown schema and changed recognizer or TypeScript versions as misses", () => {
    const root = makeDirectory("repoatlas-cache-repository-");
    const cacheDirectory = path.join(makeDirectory("repoatlas-cache-external-"), "facts");
    const initial = createImportFactsCache(options(root, cacheDirectory));
    const { key } = initial.get(input);
    initial.set(key, facts);
    const filename = path.join(cacheDirectory, `${key}.json`);
    const entry = JSON.parse(fs.readFileSync(filename, "utf8"));
    entry.schema = importFactsCacheSchema + 1;
    fs.writeFileSync(filename, JSON.stringify(entry));
    expect(createImportFactsCache(options(root, cacheDirectory)).get(input).facts).toBeNull();
    expect(createImportFactsCache({ ...options(root, cacheDirectory), recognizerDigest: "recognizer-b" }).get(input).facts).toBeNull();
    expect(createImportFactsCache({ ...options(root, cacheDirectory), typescriptVersion: "5.10.0" }).get(input).facts).toBeNull();
  });

  it("rejects repository-internal cache directories", () => {
    const root = makeDirectory("repoatlas-cache-repository-");
    expect(() => createImportFactsCache(options(root, path.join(root, ".repoatlas", "cache"))))
      .toThrow(/outside the repository/);
    expect(() => createImportFactsCache(options(root, "relative-cache")))
      .toThrow(/must be absolute/);
  });
});
