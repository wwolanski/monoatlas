/*
 * @scenario-id monoatlas-analyzer-repository-import-origins
 * @targets package:analyzer
 * @scenario includes technology types only for consumers that explicitly request them
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: includes technology types only for consumers that explicitly request them
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createImportOrigins } from "#src/features/repository/infrastructure/observation/import-origins.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("shared import provenance observations", () => {
  it("includes technology types only for consumers that explicitly request them", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-type-origins-"));
    roots.push(root);
    const importer = path.join(root, "consumer.ts");
    const barrel = path.join(root, "contracts.ts");
    fs.writeFileSync(barrel, 'import type { ReactNode } from "react"; export type { ReactNode }; export type { AxiosResponse } from "axios"; export interface Port { load(): Promise<string> }');
    const settings = { root, resolverContext: createResolverContext() };
    const runtime = createImportOrigins(settings, root);
    const contracts = createImportOrigins(settings, root, { includeTypes: true });
    expect(runtime(importer, "./contracts.js", "ReactNode")).toEqual([{ file: barrel, name: "ReactNode" }]);
    expect(contracts(importer, "./contracts.js", "ReactNode")).toContainEqual({ package: "react", name: "ReactNode" });
    expect(contracts(importer, "./contracts.js", "AxiosResponse")).toContainEqual({ package: "axios", name: "AxiosResponse" });
    expect(contracts(importer, "./contracts.js", "Port")).toEqual([{ file: barrel, name: "Port" }]);
    // The same cached source observation must not broaden the existing runtime policies.
    expect(runtime(importer, "./contracts.js", "AxiosResponse")).not.toContainEqual({ package: "axios", name: "AxiosResponse" });
  });

  it("reads re-export facts once across independent consumers and refreshes them for the next run", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-origins-"));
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
    const expected = [{ file: barrel, name: "value", transparentReexport: true }, { file: original, name: "value" }];
    expect(first(importer, "./barrel.js", "value")).toEqual(expected);
    expect(second(importer, "./barrel.js", "value")).toEqual(expected);
    for (const file of [barrel, original]) {
      expect(reads.mock.calls.filter(([target]) => target === file)).toHaveLength(1);
    }

    fs.writeFileSync(barrel, 'export { value } from "./replacement.js";\n');
    const next = createImportOrigins({ root, resolverContext: createResolverContext() }, root);
    expect(next(importer, "./barrel.js", "value")).toEqual([
      { file: barrel, name: "value", transparentReexport: true }, { file: replacement, name: "value" },
    ]);
  });

  it("marks only transparent runtime forwarding roots, including nested barrels", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-import-origin-forwarding-"));
    roots.push(root);
    const write = (name: string, content: string) => {
      const file = path.join(root, name);
      fs.writeFileSync(file, content);
      return file;
    };
    const store = write("store.ts", "export const store = {};\n");
    write("types.ts", "export type Snapshot = { count: number };\n");
    const pure = write("pure.ts", 'export { store } from "./store.js"; export type { Snapshot } from "./types.js";\n');
    const nested = write("nested.ts", 'export * from "./pure.js";\n');
    const local = write("local-helper.ts", 'export { store } from "./store.js"; export const helper = (value) => value;\n');
    const forwarded = write("forwarded-helper.ts", 'export { store } from "./store.js"; export { helper } from "./helper.js";\n');
    const helper = write("helper.ts", "export const helper = (value) => value;\n");
    const starHelper = write("star-helper.ts", "export const helper = (value) => value;\n");
    const destructuredObject = write("destructured-object.ts",
      'export { store } from "./store.js"; export * from "./star-helper.js"; const values = {}; export const { helper } = values;\n');
    const destructuredArray = write("destructured-array.ts",
      'export { store } from "./store.js"; export * from "./star-helper.js"; const values = []; export const [helper] = values;\n');
    const importer = write("consumer.ts", 'import * as dependencies from "./nested.js";\n');
    const resolve = createImportOrigins({ root, resolverContext: createResolverContext() }, root);

    expect(resolve(importer, "./pure.js", "*")).toEqual([
      { file: pure, name: "*", transparentReexport: true },
      { file: store, name: "store" },
    ]);
    expect(resolve(importer, "./nested.js", "*")).toEqual([
      { file: nested, name: "*", transparentReexport: true },
      { file: pure, name: "*", transparentReexport: true },
      { file: store, name: "store" },
    ]);
    expect(resolve(importer, "./local-helper.js", "*")).toEqual([
      { file: local, name: "*" },
      { file: store, name: "store" },
    ]);
    expect(resolve(importer, "./forwarded-helper.js", "*")).toEqual([
      { file: forwarded, name: "*", transparentReexport: true },
      { file: store, name: "store" },
      { file: helper, name: "helper" },
    ]);
    expect(resolve(importer, "./destructured-object.js", "*")).toEqual([
      { file: destructuredObject, name: "*" },
      { file: store, name: "store" },
      { file: starHelper, name: "*" },
    ]);
    expect(resolve(importer, "./destructured-object.js", "helper")).toEqual([
      { file: destructuredObject, name: "helper" },
    ]);
    expect(resolve(importer, "./destructured-array.js", "helper")).toEqual([
      { file: destructuredArray, name: "helper" },
    ]);
  });
});
