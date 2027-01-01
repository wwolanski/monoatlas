/*
 * @scenario-id monoatlas-analyzer-checks-type-locality
 * @targets package:analyzer
 * @scenario recognizes example type files while preserving consumer-locality checks
 * @flow Build source and test fixtures → run the repository checker → inspect its diagnostics and evidence.
 * @expect The analyzer reports the verified result: recognizes example type files while preserving consumer-locality checks
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeTypeLocality, observeProjectConsumers } from "#src/features/repository/composition/operations/typescript-observations.js";
import { discoverPublicApiFiles, formatTypeLocalityDiagnostic, formatTypeLocalityReport, shouldUseColor } from "#src/features/repository/infrastructure/observation/type-locality.mjs";

const temporaryRoots: string[] = [];
// These fixtures analyze local type references and use no DOM or ambient packages.
const localTypes = { lib: ["ES2022"], types: [] };
type LocalityOptions = Omit<Parameters<typeof analyzeTypeLocality>[0], "root">;

afterEach(() => {
  for (const root of temporaryRoots.splice(0))
    fs.rmSync(root, { recursive: true, force: true });
});

function project(files: Record<string, string>, options: LocalityOptions = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kukla2d-type-locality-"));
  temporaryRoots.push(root);
  const sources = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        ...localTypes,
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        target: "ES2022",
      },
      include: ["src/**/*.ts", "packages/**/*.ts"],
    }),
    ...files,
  };
  for (const [relativeFile, content] of Object.entries(sources)) {
    const fileName = path.join(root, relativeFile);
    fs.mkdirSync(path.dirname(fileName), { recursive: true });
    fs.writeFileSync(fileName, content);
  }
  return analyzeTypeLocality({ root, publicApiFiles: [], ...options });
}

describe("type locality project checker", () => {
  it("reuses compiler references for aliases without counting recursive declarations as their own consumers", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "locality-index-"));
    temporaryRoots.push(root);
    const files = ["types.ts", "consumer.ts", "other.ts"];
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: localTypes, files }));
    fs.writeFileSync(path.join(root, files[0]), "export interface Tree { next: Tree }");
    fs.writeFileSync(path.join(root, files[1]), "import type { Tree as Branch } from './types'; export const visit = (x: Branch) => x;");
    fs.writeFileSync(path.join(root, files[2]), "import type { Tree } from './types'; export const other = (x: Tree) => x;");
    const options = { root, sourceRoots: ["."], publicApiFiles: [], eligibleFiles: files.slice(0, 2) };
    const expected = analyzeTypeLocality(options);
    expect(expected).toMatchObject([{ consumers: ["consumer.ts"] }]);
    for (const selection of [files, files.slice(0, 1)]) {
      const { local } = observeProjectConsumers(root, { path: "tsconfig.json", files: selection }, [], new Set<string>(), true);
      if (!local) throw new Error("Missing local type references.");
      const localReferences = new Map([[path.join(root, "tsconfig.json"), local]]);
      expect(analyzeTypeLocality({ ...options, localReferences })).toEqual(expected);
    }
  });

  it("shares consumer observations across owners without mixing contracts or file scopes", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "locality-consumers-"));
    temporaryRoots.push(root);
    for (const owner of ["first", "second"]) {
      fs.writeFileSync(path.join(root, owner + ".ts"), "export interface Shared { text: string }");
      fs.writeFileSync(path.join(root, owner + ".json"), JSON.stringify({ compilerOptions: localTypes, files: [owner + ".ts"] }));
    }
    const files = ["a.ts", "b.ts"];
    for (const file of files) {
      fs.writeFileSync(path.join(root, file), [
        "import type { Shared as A } from './first';",
        "import type { Shared as B } from './second';",
        "export const both = (a: A, b: B) => [a, b];",
      ].join("\n"));
    }
    fs.writeFileSync(path.join(root, "consumer.json"), JSON.stringify({ compilerOptions: localTypes, files }));
    const ownerFiles = new Set(["first.ts", "second.ts"].map((file) => path.join(root, file)));
    const consumerIndex = { ownerFiles, projects: new Map<string, Map<string, Set<string>>>() };
    function inspect(owner: string, selected: string[]) {
      return analyzeTypeLocality({ root, tsconfigPath: owner + ".json", sourceRoots: ["."],
        publicApiFiles: [], consumerIndex, consumerProjects: [{ path: "consumer.json", files: selected }] });
    }
    for (const owner of ["first", "second"]) {
      expect(inspect(owner, files)).toEqual([
        expect.objectContaining({ code: "TYPE-001", file: owner + ".ts", consumers: files }),
      ]);
    }
    expect(consumerIndex.projects.size).toBe(1);
    expect(inspect("second", ["a.ts"])).toEqual([expect.objectContaining({ code: "TYPE-004", consumers: ["a.ts"] })]);
    expect(consumerIndex.projects.size).toBe(2);
  });
  it("recognizes example type files while preserving consumer-locality checks", () => {
    const files: Record<string, string> = {
      "src/_cart.types.example.ts": "export interface Cart { quantity: number }",
      "src/first.ts": "import type { Cart } from './_cart.types.example.js'; export function first(cart: Cart) { return cart.quantity }",
      "src/second.ts": "import type { Cart } from './_cart.types.example.js'; export function second(cart: Cart) { return cart.quantity + 1 }",
    };
    expect(project(files)).toEqual([]);
    Reflect.deleteProperty(files, "src/second.ts");
    expect(project(files)).toEqual([expect.objectContaining({ code: "TYPE-004", name: "Cart" })]);
  });
  it("requires a dedicated type file for a type consumed by two implementation files", () => {
    const diagnostics = project({
      "src/shared.ts": "export interface Shared { value: string }",
      "src/first.ts":
        "import type { Shared } from './shared.js'; export const first = (value: Shared) => value.value",
      "src/second.ts":
        "import type { Shared } from './shared.js'; export const second = (value: Shared) => value.value",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "Shared",
        consumers: ["src/first.ts", "src/second.ts"],
      }),
    ]);
  });

  it("can disable TYPE-001 for the whole repository", () => {
    const diagnostics = project(
      {
        "src/shared.ts": "export interface Shared { value: string }",
        "src/first.ts":
          "import type { Shared } from './shared.js'; export const first = (value: Shared) => value.value",
        "src/second.ts":
          "import type { Shared } from './shared.js'; export const second = (value: Shared) => value.value",
      },
      { ruleControls: { "TYPE-001": false } },
    );

    expect(diagnostics).toEqual([]);
  });

  it("can except TYPE-001 for a matching declaration path", () => {
    const diagnostics = project(
      {
        "src/shared.ts": "export interface Shared { value: string }",
        "src/first.ts":
          "import type { Shared } from './shared.js'; export const first = (value: Shared) => value.value",
        "src/second.ts":
          "import type { Shared } from './shared.js'; export const second = (value: Shared) => value.value",
      },
      { ruleControls: { "TYPE-001": { exceptions: ["src/shared.ts"] } } },
    );

    expect(diagnostics).toEqual([]);
  });

  it("applies configured severity to type-locality diagnostics and reports", () => {
    const diagnostics = project(
      {
        "src/shared.ts": "export interface Shared { value: string }",
        "src/first.ts":
          "import type { Shared } from './shared.js'; export const first = (value: Shared) => value.value",
        "src/second.ts":
          "import type { Shared } from './shared.js'; export const second = (value: Shared) => value.value",
      },
      { ruleControls: { "TYPE-001": { severity: "warning" } } },
    );

    expect(diagnostics[0].severity).toBe("warning");
    const report = formatTypeLocalityReport(diagnostics, {
      root: "/repo",
      color: false,
    });
    expect(report).toContain("warning  TYPE-001:");
    expect(report).toContain("✖ 1 problem (0 errors, 1 warning, 0 info)");
  });

  it("counts info diagnostics separately from warnings in the summary", () => {
    const report = formatTypeLocalityReport(
      [
        {
          code: "TYPE-003",
          name: "Unused",
          file: "src/unused.types.ts",
          line: 2,
          column: 13,
          consumers: [],
          publicContract: false,
          severity: "info",
        },
      ],
      { root: "/repo", color: false },
    );

    expect(report).toContain("info  TYPE-003:");
    expect(report).toContain("✖ 1 problem (0 errors, 0 warnings, 1 info)");
  });

  it.each([
    ["suffix file", "src/shared.types.ts"],
    ["types directory", "src/types/shared.ts"],
  ])("accepts a shared type in a %s", (_name, declarationFile) => {
    const diagnostics = project({
      [declarationFile]: "export interface Shared { value: string }",
      "src/first.ts": `import type { Shared } from './${declarationFile === "src/shared.types.ts" ? "shared.types" : "types/shared"}.js'; export const first = (value: Shared) => value.value`,
      "src/second.ts": `import type { Shared } from './${declarationFile === "src/shared.types.ts" ? "shared.types" : "types/shared"}.js'; export const second = (value: Shared) => value.value`,
    });

    expect(diagnostics).toEqual([]);
  });

  it("accepts the exact sibling type companion of its sole concrete consumer", () => {
    const diagnostics = project({
      "src/feedback.types.ts":
        "export interface FeedbackEntry { message: string }",
      "src/feedback.ts":
        "import type { FeedbackEntry } from './feedback.types.js'; export function getFeedback(): FeedbackEntry { return { message: 'ok' } }",
    });

    expect(diagnostics).toEqual([]);
  });

  it("aggregates consumers across TypeScript projects before reporting locality", () => {
    const diagnostics = project({
      "src/shared.types.ts": "export interface SharedContract { value: string }",
      "src/first.ts":
        "import type { SharedContract } from './shared.types.js'; export const first = (value: SharedContract) => value.value",
      "src/second.ts":
        "import type { SharedContract } from './shared.types.js'; export const second = (value: SharedContract) => value.value",
      "tsconfig.full.json": JSON.stringify({
        compilerOptions: {
          module: "ESNext",
          moduleResolution: "Bundler",
          strict: true,
          target: "ES2022",
        },
        include: ["src/**/*.ts"],
      }),
      "tsconfig.subset.json": JSON.stringify({
        compilerOptions: {
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
          target: "ESNext",
        },
        include: ["src/shared.types.ts", "src/first.ts"],
      }),
    }, {
      tsconfigPath: null,
      tsconfigPaths: ["tsconfig.full.json", "tsconfig.subset.json"],
    });

    expect(diagnostics).toEqual([]);
  });

  it("does not count imports and re-exports as concrete consumers", () => {
    const diagnostics = project({
      "src/value.types.ts": "export type Value = { id: string }",
      "src/barrel.ts": "export type { Value } from './value.types.js'",
      "src/unused.ts":
        "import type { Value } from './value.types.js'; export const present = true",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-003",
        name: "Value",
        consumers: [],
      }),
    ]);
  });

  it("counts aliased imports once per consumer file", () => {
    const diagnostics = project({
      "src/value.types.ts": "export type Value = { id: string }",
      "src/first.ts":
        "import type { Value as Model } from './value.types.js'; export const first = (a: Model, b: Model[]) => [a, b]",
      "src/second.ts":
        "import type { Value } from './value.types.js'; export const second = (value: Value) => value.id",
    });

    expect(diagnostics).toEqual([]);
  });

  it("requires an unnecessary local export to be removed", () => {
    const diagnostics = project({
      "src/value.ts":
        "export interface LocalValue { id: string }\nexport const id = (value: LocalValue) => value.id",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-003",
        name: "LocalValue",
        consumers: ["src/value.ts"],
      }),
    ]);
  });

  it("requires a type owned by its sole external consumer to move to that file", () => {
    const diagnostics = project({
      "src/orphan.ts": "export interface ConsumerOwned { id: string }",
      "src/consumer.ts":
        "import type { ConsumerOwned } from './orphan.js'; export const id = (value: ConsumerOwned) => value.id",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-004",
        name: "ConsumerOwned",
        consumers: ["src/consumer.ts"],
      }),
    ]);
  });

  it("does not count a recursive self-reference as a concrete consumer file", () => {
    const diagnostics = project({
      "src/tree.ts": "export interface Tree { parent?: Tree }",
      "src/consumer.ts":
        "import type { Tree } from './tree.js'; export function read(value: Tree) { return value.parent }",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-004",
        name: "Tree",
        file: "src/tree.ts",
        consumers: ["src/consumer.ts"],
      }),
    ]);
  });

  it("counts a local implementation use alongside a recursive declaration", () => {
    const diagnostics = project({
      "src/tree.ts": "export interface Tree { parent?: Tree } export function hasParent(value: Tree) { return value.parent !== undefined }",
      "src/consumer.ts":
        "import type { Tree } from './tree.js'; export function read(value: Tree) { return value.parent }",
    });

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "Tree",
        file: "src/tree.ts",
        consumers: ["src/consumer.ts", "src/tree.ts"],
      }),
    ]);
  });

  it("allows a public contract with no current concrete consumer when it is dedicated", () => {
    const diagnostics = project(
      {
        "src/public.types.ts": "export interface PublicContract { id: string }",
        "src/index.ts":
          "export type { PublicContract } from './public.types.js'",
      },
      { publicApiFiles: ["src/index.ts"] },
    );

    expect(diagnostics).toEqual([]);
  });

  it("requires a public contract to use a dedicated type location", () => {
    const diagnostics = project(
      {
        "src/public.ts": "export interface PublicContract { id: string }",
        "src/index.ts": "export type { PublicContract } from './public.js'",
      },
      { publicApiFiles: ["src/index.ts"] },
    );

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "PublicContract",
        publicContract: true,
      }),
    ]);
  });

  it("discovers package type entrypoints and feature module entrypoints", () => {
    const root = fs.mkdtempSync(
      path.join(os.tmpdir(), "kukla2d-type-entrypoints-"),
    );
    temporaryRoots.push(root);
    fs.mkdirSync(path.join(root, "packages", "demo", "src"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, "src", "features", "demo"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(root, "packages", "demo", "package.json"),
      JSON.stringify({
        exports: { ".": { types: "./src/index.ts", import: "./src/index.ts" } },
      }),
    );
    fs.writeFileSync(
      path.join(root, "packages", "demo", "src", "index.ts"),
      "export type Demo = string",
    );
    fs.writeFileSync(
      path.join(root, "src", "features", "demo", "index.ts"),
      "export type Feature = string",
    );
    fs.writeFileSync(
      path.join(root, "src", "features", "demo", "api.ts"),
      "export type Feature = string",
    );

    expect(
      discoverPublicApiFiles(root)
        .map((file) => path.relative(root, file))
        .sort(),
    ).toEqual(["packages/demo/src/index.ts", "src/features/demo/index.ts"]);

    expect(
      discoverPublicApiFiles(root, {
        featuresRoot: "src/features",
        packagesRoot: "packages",
        entrypoints: ["api.ts"],
      })
        .map((file) => path.relative(root, file))
        .sort(),
    ).toEqual(["packages/demo/src/index.ts", "src/features/demo/api.ts"]);
  });

  it("uses configured feature entrypoints when collecting public type contracts", () => {
    const diagnostics = project(
      {
        "src/features/demo/api.ts":
          "export type { Shared } from './domain/shared.js'",
        "src/features/demo/domain/shared.ts":
          "export interface Shared { id: string }",
      },
      {
        featuresRoot: "src/features",
        packagesRoot: null,
        entrypoints: ["api.ts"],
        publicApiFiles: undefined,
      },
    );

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "Shared",
        publicContract: true,
      }),
    ]);
  });

  it("automatically protects contracts exposed by package type entrypoints", () => {
    const diagnostics = project(
      {
        "packages/demo/package.json": JSON.stringify({
          exports: {
            ".": { types: "./src/index.ts", import: "./src/index.ts" },
          },
        }),
        "packages/demo/src/public.types.ts":
          "export interface PublicContract { id: string }",
        "packages/demo/src/index.ts":
          "export type { PublicContract } from './public.types.js'",
      },
      { publicApiFiles: undefined },
    );

    expect(diagnostics).toEqual([]);
  });

  it("maps built package type entrypoints to source for public contract discovery", () => {
    const diagnostics = project(
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            target: "ES2022",
          },
          include: ["packages/**/*.ts"],
        }),
        "packages/jpk/package.json": JSON.stringify({
          exports: {
            ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
            "./schema": { import: "./dist/schema/index.js" },
          },
        }),
        "packages/jpk/tsconfig.build.json": JSON.stringify({
          compilerOptions: { rootDir: "src", outDir: "dist" },
        }),
        "packages/jpk/src/index.ts":
          "export type { PublicContract } from './contracts.types.js'",
        "packages/jpk/src/schema/index.ts": "export const schema = 'schema'",
        "packages/jpk/src/contracts.types.ts":
          "export interface PublicContract { id: string }",
      },
      {
        publicApiFiles: undefined,
        featuresRoot: null,
        packagesRoot: "packages",
        sourceRoots: ["packages"],
      },
    );

    expect(diagnostics).toEqual([]);
  });

  it("analyzes package projects alongside the primary project and deduplicates results", () => {
    const diagnostics = project(
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            target: "ES2022",
          },
          include: ["src/**/*.ts", "packages/**/*.ts"],
        }),
        "src/app.ts": "export const app = true",
        "packages/demo/tsconfig.json": JSON.stringify({
          compilerOptions: {
            module: "ESNext",
            moduleResolution: "Bundler",
            strict: true,
            target: "ES2022",
          },
          include: ["**/*.ts"],
        }),
        "packages/demo/types.ts": "export interface Shared { id: string }",
        "packages/demo/first.ts":
          "import type { Shared } from './types.js'; export const first = (value: Shared) => value.id",
        "packages/demo/second.ts":
          "import type { Shared } from './types.js'; export const second = (value: Shared) => value.id",
      },
      {
        tsconfigPaths: ["packages/demo/tsconfig.json"],
        sourceRoots: ["src", "packages"],
        featuresRoot: null,
        packagesRoot: "packages",
      },
    );

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "Shared",
        file: "packages/demo/types.ts",
        consumers: ["packages/demo/first.ts", "packages/demo/second.ts"],
      }),
    ]);
  });

  it("applies TYPE-001 independently of package policy and respects ordinary rule controls", () => {
    const files = {
      "packages/demo/package.json": JSON.stringify({
        exports: { ".": "./src/index.ts" },
      }),
      "packages/demo/src/index.ts":
        "export interface PublicContract { id: string }",
    };
    const baseOptions = {
      publicApiFiles: undefined,
      featuresRoot: null,
      packagesRoot: "packages",
      sourceRoots: ["packages"],
    };

    for (const enabled of [true, false]) {
      const options = { ...baseOptions, packagePolicy: { enabled, packages: {} } };
      expect(project(files, options)).toEqual([
        expect.objectContaining({ code: "TYPE-001", name: "PublicContract",
          file: "packages/demo/src/index.ts", publicContract: true }),
      ]);
      expect(project(files, { ...options, ruleControls: { "TYPE-001": { enabled: false } } })).toEqual([]);
      expect(project(files, { ...options, ruleControls: { "TYPE-001": { exceptions: ["packages/demo/src/index.ts"] } } })).toEqual([]);
    }
  });

  it("includes .mts package sources with package policy disabled", () => {
    const diagnostics = project(
      {
        "tsconfig.json": JSON.stringify({
          compilerOptions: {
            module: "NodeNext",
            moduleResolution: "NodeNext",
            strict: true,
            target: "ES2022",
          },
          include: ["packages/**/*.mts"],
        }),
        "packages/demo/package.json": JSON.stringify({
          exports: { ".": "./src/index.mts" },
        }),
        "packages/demo/src/index.mts":
          "export interface PublicMtsContract { id: string }",
      },
      {
        publicApiFiles: undefined,
        featuresRoot: null,
        packagesRoot: "packages",
        sourceRoots: ["packages"],
        packagePolicy: { enabled: false, packages: {} },
      },
    );

    expect(diagnostics).toEqual([
      expect.objectContaining({
        code: "TYPE-001",
        name: "PublicMtsContract",
        file: "packages/demo/src/index.mts",
        publicContract: true,
      }),
    ]);
  });

  it("checks both application and package declarations with package policy disabled", () => {
    const diagnostics = project(
      {
        "src/types.ts": "export interface Shared { id: string }",
        "src/first.ts":
          "import type { Shared } from './types.js'; export const first = (value: Shared) => value.id",
        "src/second.ts":
          "import type { Shared } from './types.js'; export const second = (value: Shared) => value.id",
        "packages/demo/package.json": JSON.stringify({
          exports: { ".": "./src/index.ts" },
        }),
        "packages/demo/src/index.ts":
          "export interface PackageContract { id: string }",
      },
      {
        publicApiFiles: undefined,
        packagePolicy: { enabled: false, packages: {} },
      },
    );

    expect(diagnostics).toHaveLength(2);
    expect(diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "TYPE-001", name: "Shared", file: "src/types.ts" }),
      expect.objectContaining({ code: "TYPE-001", name: "PackageContract", file: "packages/demo/src/index.ts" }),
    ]));
  });

  it("formats diagnostics from the central lint message registry", () => {
    const message = formatTypeLocalityDiagnostic({
      code: "TYPE-004",
      name: "FeedbackEntry",
      file: "src/domain/editorModeFeedback.types.ts",
      line: 1,
      column: 18,
      consumers: ["src/domain/editorModeFeedback.ts"],
      publicContract: false,
    });

    expect(message).toContain(
      'TYPE-004: Single-consumer type declaration "FeedbackEntry" must stay local to its owner.',
    );
    expect(message).toContain("Consumer: src/domain/editorModeFeedback.ts");
  });

  it("formats a plain stylish report grouped by absolute file path", () => {
    const report = formatTypeLocalityReport(
      [
        {
          code: "TYPE-004",
          name: "FeedbackEntry",
          file: "src/domain/editorModeFeedback.types.ts",
          line: 1,
          column: 18,
          consumers: ["src/domain/editorModeFeedback.ts"],
          publicContract: false,
        },
      ],
      { root: "/repo", color: false },
    );

    expect(report).toContain(
      path.resolve("/repo/src/domain/editorModeFeedback.types.ts"),
    );
    expect(report).toContain(
      '1:18  error  TYPE-004: Single-consumer type declaration "FeedbackEntry"',
    );
    expect(report).toContain("type-locality");
    expect(report).toContain("✖ 1 problem (1 error, 0 warnings, 0 info)");
    expect(report).not.toContain("\u001B[");
  });

  it("adds ANSI styling only when color output is enabled", () => {
    const diagnostic = {
      code: "TYPE-003",
      name: "Unused",
      file: "src/unused.types.ts",
      line: 2,
      column: 13,
      consumers: [],
      publicContract: false,
    };

    expect(
      formatTypeLocalityReport([diagnostic], { root: "/repo", color: true }),
    ).toContain("\u001B[31merror\u001B[39m");
    expect(
      shouldUseColor({ stream: { isTTY: false }, env: { FORCE_COLOR: "1" } }),
    ).toBe(true);
    expect(
      shouldUseColor({ stream: { isTTY: true }, env: { NO_COLOR: "" } }),
    ).toBe(false);
    expect(
      shouldUseColor({ stream: { isTTY: true }, env: { FORCE_COLOR: "0" } }),
    ).toBe(false);
  });
});
