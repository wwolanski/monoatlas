/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-no-internal-reexports
 * @targets package:analyzer
 * @scenario maps conditional and subpath dist exports through tsconfig.build.json
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: maps conditional and subpath dist exports through tsconfig.build.json
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterEach, describe, expect, it } from "vitest";

import indirectRule from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-indirect-reexports.js";
import rule from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import { discoverPackageSourceEntrypoints, isDesignatedPublicApi } from "#src/features/repository/composition/operations/typescript.js";
import { observeRepositorySelection } from "#src/features/repository/selection.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixtureRoot = fixturePath(
  "eslint-rules",
  "architecture",
  "no-internal-reexports",
);
const internalFile = path.join(
  fixtureRoot,
  "src",
  "features",
  "example",
  "domain",
  "forwarder.ts",
);
const featurePublicApi = path.join(
  fixtureRoot,
  "src",
  "features",
  "example",
  "index.ts",
);
const internalIndex = path.join(
  fixtureRoot,
  "src",
  "features",
  "example",
  "domain",
  "index.ts",
);
const packagePublicApi = path.join(
  fixtureRoot,
  "packages",
  "example",
  "src",
  "public.ts",
);

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createPackageRoot(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-api-"));
  temporaryRoots.push(root);
  for (const [relativePath, contents] of Object.entries(files)) {
    const filePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, contents);
  }
  return root;
}

const error = (symbol: string, source: string, filename = internalFile) => ({
  messageId: "internalReExport",
  data: {
    forwardingFile: path
      .relative(process.cwd(), filename)
      .split(path.sep)
      .join("/"),
    symbol,
    source,
  },
});

const named = "import { foo } from './private.js'; ";
const namespace = "import * as ns from './private.js'; ";
ruleTester.run("no-indirect-reexports", eslintRule(indirectRule), {
  valid: [
    { code: namespace + "export const copy = ns.foo;", filename: featurePublicApi },
    ...[
      named + "export { foo };",
      named + "export default foo;",
      named + "export default (foo);",
      named + "export const service = createService(foo);",
      named + "export function use(foo: string) { const copy = foo; return copy; }",
      named + "export const copy = foo.property;",
      named + "let copy = foo; export { copy };",
      named + "const a = b; const b = a; export { a };",
      namespace + "export const copy = ns[key];",
      namespace + "export const copy = ns.foo.bar;",
      namespace + "export const copy = flag ? ns.foo : ns.bar;",
      "export { foo } from './private.js';",
    ].map(code => ({ code, filename: internalFile })),
  ],
  invalid: [
    named + "const copy = foo; export { copy };",
    named + "export const copy = foo;",
    named + "const a = foo; const b = a; export const copy = b;",
    namespace + "export const copy = ns.foo;",
    namespace + "const a = ns; export const copy = (a['foo'] as Fn)!;",
    namespace + "export const { foo: copy } = ns;",
    namespace + "const original = ns.foo; export { original as copy };",
    namespace + "export default ns.foo;",
    namespace + "export const copy = ns;",
  ].map(code => ({ code, filename: internalFile, errors: [{
    ...error(code.includes("export default") ? "default" : "copy", "./private.js"), messageId: "indirectReExport",
  }] })),
});

ruleTester.run("no-internal-reexports", eslintRule(rule), {
  valid: [
    {
      name: "allows a locally declared runtime export",
      code: "function run() {}\nexport { run }\n",
      filename: internalFile,
    },
    {
      name: "allows a locally declared type export",
      code: "interface Options {}\nexport type { Options }\n",
      filename: internalFile,
    },
    {
      name: "allows an import that is not exported",
      code: "import type { Options } from './options.js'\nexport function useOptions(value: Options) { return value }\n",
      filename: internalFile,
    },
    {
      name: "allows re-exports from a feature public API",
      code: "export type { Options } from './domain/options.js'\n",
      filename: featurePublicApi,
    },
    {
      name: "allows re-exports from a package.json entrypoint",
      code: "export { run } from './run.js'\n",
      filename: packagePublicApi,
    },
  ],
  invalid: [
    {
      name: "rejects a named runtime re-export",
      code: "export { run } from './run.js'\n",
      filename: internalFile,
      errors: [error("run", "./run.js")],
    },
    {
      name: "rejects every symbol in a named re-export",
      code: "export type { Options, Result } from './contracts.js'\n",
      filename: internalFile,
      errors: [
        error("Options", "./contracts.js"),
        error("Result", "./contracts.js"),
      ],
    },
    {
      name: "rejects an inline type re-export",
      code: "export { type Options } from './options.js'\n",
      filename: internalFile,
      errors: [error("Options", "./options.js")],
    },
    {
      name: "rejects a wildcard re-export",
      code: "export * from './run.js'\n",
      filename: internalFile,
      errors: [error("*", "./run.js")],
    },
    {
      name: "rejects a namespace re-export",
      code: "export * as helpers from './helpers.js'\n",
      filename: internalFile,
      errors: [error("helpers", "./helpers.js")],
    },
    {
      name: "rejects an imported binding exported later",
      code: "import { run } from './run.js'\nexport { run }\n",
      filename: internalFile,
      errors: [error("run", "./run.js")],
    },
    {
      name: "rejects an imported binding exported under an alias",
      code: "import type { Options as InternalOptions } from './options.js'\nexport type { InternalOptions as Options }\n",
      filename: internalFile,
      errors: [error("Options", "./options.js")],
    },
    {
      name: "rejects an imported binding exported as default",
      code: "import run from './run.js'\nexport default run\n",
      filename: internalFile,
      errors: [error("default", "./run.js")],
    },
    {
      name: "does not treat an internal index as a public API",
      code: "export { run } from './run.js'\n",
      filename: internalIndex,
      errors: [error("run", "./run.js", internalIndex)],
    },
  ],
});

describe("package source public API discovery", () => {
  it("maps conditional and subpath dist exports through tsconfig.build.json", () => {
    const root = createPackageRoot({
      "packages/jpk/package.json": JSON.stringify({
        exports: {
          ".": { types: "./dist/index.d.ts", import: "./dist/index.js" },
          "./schema": { import: "./dist/schema/index.js" },
        },
        main: "./dist/index.js",
        types: "./dist/index.d.ts",
      }),
      "packages/jpk/tsconfig.build.json": JSON.stringify({
        compilerOptions: { rootDir: "src", outDir: "dist" },
      }),
      "packages/jpk/src/index.ts": "export const api = true",
      "packages/jpk/src/schema/index.ts": "export const schema = true",
      "packages/jpk/src/private/index.ts": "export const privateApi = true",
    });
    const packageRoot = path.join(root, "packages/jpk");

    expect(
      discoverPackageSourceEntrypoints(packageRoot, { repositoryRoot: root })
        .map((file) => path.relative(packageRoot, file).split(path.sep).join("/"))
        .sort(),
    ).toEqual(["src/index.ts", "src/schema/index.ts"]);
    expect(
      isDesignatedPublicApi(path.join(packageRoot, "src/index.ts"), root, {
        root,
      }),
    ).toBe(true);
    expect(
      isDesignatedPublicApi(path.join(packageRoot, "src/private/index.ts"), root, {
        root,
      }),
    ).toBe(false);
  });

  it("accepts explicit source entrypoint overrides relative to the package root", () => {
    const root = createPackageRoot({
      "packages/kukla/package.json": JSON.stringify({
        exports: { ".": "./dist/index.js", "./declared": "./src/declared.ts" },
      }),
      "packages/kukla/src/public.ts": "export const api = true",
      "packages/kukla/src/declared.ts": "export const declared = true",
      "packages/kukla/src/index.ts": "export const internal = true",
    });
    const packageRoot = path.join(root, "packages/kukla");
    const options = {
      root,
      packagePolicy: {
        enabled: true,
        packages: {
          "packages/kukla": { enabled: true, sourceEntrypoints: ["src/public.ts"] },
        },
      },
    };

    expect(isDesignatedPublicApi(path.join(packageRoot, "src/public.ts"), root, options))
      .toBe(true);
    expect(isDesignatedPublicApi(path.join(packageRoot, "src/declared.ts"), root, options))
      .toBe(true);
    expect(isDesignatedPublicApi(path.join(packageRoot, "src/index.ts"), root, options))
      .toBe(false);
  });

  it("expands manifest wildcard exports through the configured build output", () => {
    const root = createPackageRoot({
      "packages/wildcard/package.json": JSON.stringify({
        exports: { "./*": "./dist/*.js" },
      }),
      "packages/wildcard/tsconfig.build.json": JSON.stringify({
        compilerOptions: { rootDir: "src", outDir: "dist" },
        files: [
          "src/contract.ts",
          "src/nested/entry.ts",
          "src/ambiguous.ts",
          "src/ambiguous.tsx",
        ],
      }),
      "packages/wildcard/src/contract.ts": "export interface Contract {}",
      "packages/wildcard/src/nested/entry.ts": "export const entry = true",
      "packages/wildcard/src/ambiguous.ts": "export const fromTs = true",
      "packages/wildcard/src/ambiguous.tsx": "export const fromTsx = true",
    });
    const packageRoot = path.join(root, "packages/wildcard");

    expect(
      discoverPackageSourceEntrypoints(packageRoot, { repositoryRoot: root })
        .map((file) => path.relative(packageRoot, file).split(path.sep).join("/"))
        .sort(),
    ).toEqual(["src/contract.ts", "src/nested/entry.ts"]);
  });

  it("uses the supplied selection for wildcard exports and skips project files outside the repository", () => {
    const outer = createPackageRoot({
      "shared/external.ts": "export const external = true;",
      "repo/packages/wildcard/package.json": JSON.stringify({ exports: { "./a/*": "./dist/*.js", "./b/*": "./dist/*.js" } }),
      "repo/packages/wildcard/tsconfig.build.json": JSON.stringify({
        compilerOptions: { rootDir: "../../..", outDir: "dist" },
        files: ["src/local.ts", "../../../shared/external.ts"],
      }),
      "repo/packages/wildcard/src/local.ts": "export const local = true;",
    });
    const root = path.join(outer, "repo");
    const selection = observeRepositorySelection(root);
    const observed: string[] = [];
    const entries = discoverPackageSourceEntrypoints(path.join(root, "packages/wildcard"), {
      repositoryRoot: root,
      selection: { ...selection, classify: (file, options) => { observed.push(file); return selection.classify(file, options); } },
    });
    expect(entries).toContain(path.join(root, "packages/wildcard/src/local.ts"));
    expect(observed.length).toBeGreaterThan(0);
    expect(observed.every((file) => !file.startsWith("../"))).toBe(true);
  });

  it("keeps manifest direct source exports when package policy is disabled", () => {
    const root = createPackageRoot({
      "packages/demo/package.json": JSON.stringify({
        exports: { ".": "./src/index.ts" },
      }),
      "packages/demo/src/index.ts": "export const api = true",
      "packages/demo/src/override.ts": "export const other = true",
    });
    const packageRoot = path.join(root, "packages/demo");

    expect(
      discoverPackageSourceEntrypoints(packageRoot, {
        repositoryRoot: root,
        packagePolicy: {
          enabled: false,
          packages: {
            "packages/demo": { enabled: true, sourceEntrypoints: ["src/override.ts"] },
          },
        },
      }),
    ).toEqual([path.join(packageRoot, "src/index.ts")]);
  });
});
