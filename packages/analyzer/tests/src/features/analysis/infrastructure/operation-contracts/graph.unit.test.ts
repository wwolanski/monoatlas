import path from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { collectGraphFacts } from "#src/features/analysis/infrastructure/operation-contracts/graph.js";

const root = "/repo";

function sourceMap(files: Record<string, string>) {
  return new Map(Object.entries(files).map(([file, text]) => {
    const filename = path.resolve(root, file);
    const extension = path.extname(file).toLowerCase();
    const kind = extension === ".tsx" ? ts.ScriptKind.TSX : extension === ".jsx" ? ts.ScriptKind.JSX
      : [".ts", ".mts", ".cts"].includes(extension) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    return [file, ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true, kind)];
  }));
}

function context(files: Record<string, string>, resolutionTable: Record<string, string> = {}, config: Parameters<typeof collectGraphFacts>[2]["config"] = {}) {
  const sources = sourceMap(files);
  const resolveCalls: { specifier: string; containingFile: string; host?: string }[] = [];
  const relative = (filename: string) => path.relative(root, filename).split(path.sep).join("/");
  const options = { noResolve: true, noLib: true, types: [], paths: { "@web/*": ["apps/web/src/*"] } };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => sources.get(relative(name));
  const program = ts.createProgram([...sources.values()].map(({ fileName }) => fileName), options, host);
  const sourceFile = sources.get("src/entry.ts") ?? sources.get("scripts/generate.ts");
  if (!sourceFile) throw new Error("Missing test entry source.");
  return {
    cwd: root,
    config,
    sourceFile,
    testOnly: false,
    program,
    checker: {
      getSymbolAtLocation: (node: ts.Node) => ({ flags: ts.isIdentifier(node) && node.text === "ThemeModel" ? ts.SymbolFlags.Interface : ts.SymbolFlags.Function }),
    } as ts.TypeChecker,
    source: (file: string) => sources.get(file),
    relative,
    resolve(specifier: string, containingFile: string, host?: string) {
      resolveCalls.push({ specifier, containingFile, host });
      return resolutionTable[JSON.stringify([specifier, containingFile, host])] ?? null;
    },
    resolveCalls,
  };
}

const key = (specifier: string, file: string, host: string) => JSON.stringify([specifier, file, host]);

describe("operation-contract graph facts", () => {
  it("finds the shortest browser stylesheet path through value imports and ignores erased type paths", () => {
    const state = context({
      "src/entry.ts": [
        'export { runLong } from "./long.js";',
        'export { runShort } from "./short.js";',
        'import type { Theme } from "./types.js";',
        'export { ThemeModel } from "./theme-types.js";',
        'void import("./deferred.js");',
      ].join("\n"),
      "src/long.ts": 'export { item } from "./long-middle.js";',
      "src/long-middle.ts": 'import "./long.css"; export const item = true;',
      "src/short.ts": 'import "./short.css"; export const runShort = true;',
      "src/types.ts": 'import "./type-import.css"; export interface Theme {}',
      "src/theme-types.ts": 'import "./type-export.css"; export interface ThemeModel {}',
      "src/deferred.ts": 'import "./deferred.css";',
    }, {
      [key("./long.js", "src/entry.ts", "browser")]: "src/long.ts",
      [key("./short.js", "src/entry.ts", "browser")]: "src/short.ts",
      [key("./long-middle.js", "src/long.ts", "browser")]: "src/long-middle.ts",
      [key("./long.css", "src/long-middle.ts", "browser")]: "src/long.css",
      [key("./short.css", "src/short.ts", "browser")]: "src/short.css",
      [key("./types.js", "src/entry.ts", "browser")]: "src/types.ts",
      [key("./theme-types.js", "src/entry.ts", "browser")]: "src/theme-types.ts",
      [key("./deferred.js", "src/entry.ts", "browser")]: "src/deferred.ts",
    });

    const facts = collectGraphFacts("BOUNDARY-067", { file: "src/entry.ts", host: "browser" }, state);

    expect(facts.stylesheet).toMatchObject({
      stylesheet: "src/short.css",
      chain: [
        { from: "src/entry.ts", target: "src/short.ts", specifier: "./short.js" },
        { from: "src/short.ts", target: "src/short.css", specifier: "./short.css" },
      ],
    });
    expect(facts.unknowns.map(({ reason }) => reason)).toContainEqual(expect.stringContaining("Deferred import \"./deferred.js\""));
    expect(state.resolveCalls.every(({ host }) => host === "browser")).toBe(true);
    expect(state.resolveCalls.map(({ specifier }) => specifier)).not.toContain("./types.js");
    expect(state.resolveCalls.map(({ specifier }) => specifier)).not.toContain("./theme-types.js");
  });

  it("allows source reached through an approved tooling entrypoint and finds the first private app import", () => {
    const state = context({
      "scripts/generate.ts": [
        'import { helpers } from "./helpers.js";',
        'import { createMap } from "../apps/web/src/features/maps/ui/model.js";',
        'import type { MapContract } from "../apps/web/src/domain/maps.js";',
        "void import(modulePath);",
      ].join("\n"),
      "scripts/helpers.ts": 'export { generate } from "@web/tooling";',
      "apps/web/src/tooling.ts": 'export { mapSource } from "./private-helper.js";',
      "apps/web/src/private-helper.ts": "export const mapSource = true;",
      "apps/web/src/features/maps/ui/model.ts": "export const createMap = true;",
      "apps/web/src/domain/maps.ts": "export interface MapContract {}",
    }, {
      [key("./helpers.js", "scripts/generate.ts", "node")]: "scripts/helpers.ts",
      [key("../apps/web/src/features/maps/ui/model.js", "scripts/generate.ts", "node")]: "apps/web/src/features/maps/ui/model.ts",
      [key("@web/tooling", "scripts/helpers.ts", "node")]: "apps/web/src/tooling.ts",
      [key("./private-helper.js", "apps/web/src/tooling.ts", "node")]: "apps/web/src/private-helper.ts",
    });

    const facts = collectGraphFacts("BOUNDARY-069", {
      file: "scripts/generate.ts",
      applicationRoot: "apps/web",
      applicationEntrypoints: ["apps/web/src/tooling.ts"],
    }, state);

    expect(facts.privateImports.map(({ target }) => target)).toEqual(["apps/web/src/features/maps/ui/model.ts"]);
    expect(facts.privateImports[0].chain).toMatchObject([
      { from: "scripts/generate.ts", target: "apps/web/src/features/maps/ui/model.ts", line: 2, column: 1 },
    ]);
    expect(facts.unknowns.map(({ reason }) => reason)).toContainEqual(expect.stringContaining("Computed dynamic import"));
    expect(state.resolveCalls.every(({ host }) => host === "node")).toBe(true);
    expect(state.resolveCalls.map(({ specifier }) => specifier)).not.toContain("../apps/web/src/domain/maps.js");
  });

  it("records unresolved local aliases as unknown instead of treating them as inspected", () => {
    const state = context({
      "src/entry.ts": 'export { run } from "@web/missing.js";',
    });

    const facts = collectGraphFacts("BOUNDARY-067", { file: "src/entry.ts", host: "node" }, state);

    expect(facts.stylesheet).toBeNull();
    expect(facts.unknowns).toEqual([expect.objectContaining({ reason: expect.stringContaining("Could not resolve static import") })]);
  });

  it("recognizes unresolved repository tooling aliases as local unknowns", () => {
    const state = context({
      "scripts/generate.ts": 'import { generate } from "@tooling/missing.js";',
    }, {}, { tooling: { alias: "@tooling" } });

    const facts = collectGraphFacts("BOUNDARY-069", {
      file: "scripts/generate.ts",
      applicationRoot: "apps/web",
      applicationEntrypoints: [],
    }, state);

    expect(facts.unknowns).toEqual([expect.objectContaining({ reason: expect.stringContaining("Could not resolve static import") })]);
  });
});
