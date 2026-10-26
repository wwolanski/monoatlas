import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createImportOrigins } from "@/infrastructure/repository/import-origins.js";
import { createResolverContext } from "@/infrastructure/repository/resolver-context.js";

const roots = [];
afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("shared import provenance observations", () => {
  it("reads re-export facts once across independent consumers and refreshes them for the next run", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-import-origins-"));
    roots.push(root);
    const barrel = path.join(root, "barrel.ts");
    const original = path.join(root, "original.ts");
    const replacement = path.join(root, "replacement.ts");
    const importer = path.join(root, "consumer.ts");
    fs.writeFileSync(barrel, 'export { value } from "./original.js";\n');
    fs.writeFileSync(original, "export const value = 1;\n");
    fs.writeFileSync(replacement, "export const value = 2;\n");
    fs.writeFileSync(importer, 'import { value } from "./barrel.js";\n');
    const settings = { root, resolverContext: createResolverContext() };
    const first = createImportOrigins(settings, root);
    const second = createImportOrigins(settings, root);
    const reads = vi.spyOn(fs, "readFileSync");
    const expected = [{ file: barrel, name: "value" }, { file: original, name: "value" }];
    expect(first(importer, "./barrel.js", "value")).toEqual(expected);
    expect(second(importer, "./barrel.js", "value")).toEqual(expected);
    for (const file of [barrel, original]) {
      expect(reads.mock.calls.filter(([target]) => target === file)).toHaveLength(1);
    }

    fs.writeFileSync(barrel, 'export { value } from "./replacement.js";\n');
    const next = createImportOrigins({ root, resolverContext: createResolverContext() }, root);
    expect(next(importer, "./barrel.js", "value")).toEqual([
      { file: barrel, name: "value" }, { file: replacement, name: "value" },
    ]);
  });
});
