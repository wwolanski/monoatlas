import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { resolveExport } from "#src/features/repository/infrastructure/observation/port-adapter/modules.js";

function resolve(sources: Record<string, string>, name: string) {
  const modules = new Map(Object.entries(sources).map(([file, source]) => [
    file, { file, contents: source, sourceFile: ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true) },
  ]));
  return resolveExport(modules.get("index.ts") ?? null, name, (file) => modules.get(file) ?? null, (importer, specifier) => {
    if (specifier === "external-package") return { file: null, reason: "external-module" };
    const file = path.posix.join(path.posix.dirname(importer), specifier.replace(/\.js$/, ".ts"));
    return modules.has(file) ? { file } : { file: null, reason: "unresolved-local-module" };
  });
}

describe("resolveExport through wildcard re-exports", () => {
  it("finds a named type through a package's public export chain", () => {
    expect(resolve({
      "index.ts": 'export * from "./scenarios/index.js";',
      "scenarios/index.ts": 'export * from "./observations.js";',
      "scenarios/observations.ts": "export interface ScenarioTakeMetadata { id: string }",
    }, "ScenarioTakeMetadata")).toMatchObject({
      status: "resolved", file: "scenarios/observations.ts", name: "ScenarioTakeMetadata", kind: "type",
    });
  });

  it("keeps a type-only path type-only and merges it with a runtime path to the same binding", () => {
    const files = {
      "index.ts": 'export * from "./types.js";',
      "types.ts": 'export type * from "./shared.js";',
      "shared.ts": "export function read() {}",
    };
    expect(resolve(files, "read")).toMatchObject({ status: "resolved", file: "shared.ts", typeOnly: true });

    files["index.ts"] = 'export * from "./shared.js"; export * from "./types.js";';
    expect(resolve(files, "read")).toMatchObject({ status: "resolved", file: "shared.ts", typeOnly: false });
  });

  it("reports distinct declarations for the same name as ambiguous", () => {
    expect(resolve({
      "index.ts": 'export * from "./first.js"; export * from "./second.js";',
      "first.ts": "export interface Input { first: string }",
      "second.ts": "export interface Input { second: string }",
    }, "Input")).toEqual({ status: "unknown", reason: "ambiguous-reexport" });
  });

  it.each([
    ['export * from "./missing.js";', "unresolved-local-module"],
    ['export * from "./index.js";', "cyclic-reexport"],
    ['export * from "external-package";', "unresolved-wildcard-reexport"],
  ])("keeps a known candidate unresolved alongside %s", (uncertainExport, reason) => {
    expect(resolve({
      "index.ts": `export * from "./known.js"; ${uncertainExport}`,
      "known.ts": "export interface Input { value: string }",
    }, "Input")).toEqual({ status: "unknown", reason });
  });

  it("gives an explicit named export precedence over wildcard re-exports", () => {
    expect(resolve({
      "index.ts": 'export * from "./missing.js"; export { Input } from "./known.js";',
      "known.ts": "export interface Input { value: string }",
    }, "Input")).toMatchObject({ status: "resolved", file: "known.ts" });
  });

  it("omits a default export and its local name from a bare wildcard", () => {
    const files = {
      "index.ts": 'export * from "./source.js";',
      "source.ts": "export default function read() {}",
    };
    expect(resolve(files, "default")).toEqual({ status: "missing" });
    expect(resolve(files, "read")).toEqual({ status: "missing" });

    files["index.ts"] = 'export { default as read } from "./source.js";';
    expect(resolve(files, "read")).toMatchObject({ status: "resolved", file: "source.ts", name: "read" });
  });

  it("keeps an explicit namespace export from resolving to a wildcard's different binding", () => {
    expect(resolve({
      "index.ts": 'export * as api from "./namespace.js"; export * from "./source.js";',
      "namespace.ts": "export const version = 1;",
      "source.ts": "export const api = true;",
    }, "api")).toEqual({ status: "unknown", reason: "unsupported-namespace-reexport" });
  });
});
