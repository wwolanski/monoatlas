import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createImportFactsCache } from "#src/features/repository/infrastructure/observation/import-facts-cache.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function cacheForTest() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-validation-"));
  roots.push(root);
  return createImportFactsCache({ root, recognizerDigest: root, typescriptVersion: "test" });
}

const validImport = { specifier: "./module.js", form: "import", kind: "value", importedNames: ["value"], line: 1, column: 1 };

describe("import facts cache validation", () => {
  it("retains recognized forwarding, surface, glob and factory facts", () => {
    const cache = cacheForTest();
    const input = { relativePath: "src/index.ts", scriptKind: 3, source: "valid" };
    const facts = { imports: [{ ...validImport, form: "import" as const, kind: "value" as const,
      forwarded: [{ imported: "value", exported: "renamed", line: 1, column: 2, except: ["other"] }],
      surface: [{ imported: "value", exported: "renamed", line: 1, column: 2, relation: "delegate" as const, call: 0 }] },
    { specifier: "./*.js", form: "vite-glob" as const, kind: "value" as const, line: 2, column: 1,
      globPatterns: ["./*.js"], globMode: "module" as const, globQuery: null }],
    declarations: [{ exported: "create", line: 1, parameter: 0, creates: true }] };
    cache.set(cache.get(input).key, facts);
    expect(cache.get(input).facts).toEqual(facts);
  });

  it.each([
    ["primitive forwarding", { forwarded: ["value"] }],
    ["invalid forwarding position", { forwarded: [{ imported: "x", exported: "y", line: "1" }] }],
    ["invalid exclusions", { forwarded: [{ imported: "x", exported: "y", except: [false] }] }],
    ["array surface binding", { surface: [[]] }],
    ["unknown surface relation", { surface: [{ imported: "x", exported: "y", line: 1, column: 1, relation: "other" }] }],
    ["negative surface parameter", { surface: [{ imported: "x", exported: "y", line: 1, column: 1, relation: "factory", parameter: -1 }] }],
  ])("rejects %s", (_label, extra) => {
    const cache = cacheForTest();
    const input = { relativePath: "src/index.ts", scriptKind: 3, source: "invalid" };
    const { key } = cache.get(input);
    Reflect.apply(cache.set.bind(cache), undefined, [key, { imports: [{ ...validImport, ...extra }], declarations: [] }]);
    expect(cache.stats.ignored).toBe(1);
    expect(cache.get(input).facts).toBeNull();
  });
});
