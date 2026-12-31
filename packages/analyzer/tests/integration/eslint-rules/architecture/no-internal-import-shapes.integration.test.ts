/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-no-internal-import-shapes
 * @targets package:analyzer
 * @scenario checks namespace imports and aliases against resolved workspace ownership
 * @flow Lint focused import shapes → inspect internal workspace findings and external or unchanged imports.
 * @expect Reports internal namespace imports and changed local bindings while allowing external and unresolved sources.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, it } from "vitest";

import noInternalImportAliases from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-import-aliases.js";
import noInternalNamespaceImports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-namespace-imports.js";
import { xstateCompositionProviderSource } from "#src/features/seed/infrastructure/generation/xstate-runtime-source.js";

import { eslintRule } from "../eslint-compat.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const temporaryRoots: string[] = [];
const ruleTester = new RuleTester({
  languageOptions: { ecmaVersion: "latest", parser: tseslint.parser, sourceType: "module" },
});

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-internal-imports-"));
  temporaryRoots.push(root);
  const sourceRoot = path.join(root, "packages", "example", "src");
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.mkdirSync(path.join(root, "packages", "other", "src"), { recursive: true });
  fs.writeFileSync(path.join(root, "packages", "example", "package.json"), JSON.stringify({ name: "@fixture/example" }));
  fs.writeFileSync(path.join(root, "packages", "other", "package.json"), JSON.stringify({ name: "@fixture/other" }));
  fs.writeFileSync(path.join(sourceRoot, "internal.ts"), "export interface Options {}\nexport const run = () => {};\n");
  fs.writeFileSync(path.join(sourceRoot, "consumer.ts"), "export {};\n");
  fs.writeFileSync(path.join(root, "packages", "other", "src", "index.ts"), "export const other = {};\n");
  const project = path.join(root, "tsconfig.json");
  fs.writeFileSync(project, JSON.stringify({ compilerOptions: {
    baseUrl: ".",
    paths: { "@fixture/*": ["packages/*/src/index.ts"], "@alias/*": ["packages/*/src/index.ts"] },
  } }));
  return {
    filename: path.join(sourceRoot, "consumer.ts"),
    settings: { monoatlas: { root, packageRoot: "packages/example", paths: { packages: "packages" },
      moduleResolutionProjects: [project] } },
  };
}

function serverFixture() {
  const { settings: { monoatlas } } = fixture();
  const { root, moduleResolutionProjects } = monoatlas;
  const filename = path.join(root, "server/src/main.ts");
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, "export {};");
  return { filename, settings: { monoatlas: { root, moduleResolutionProjects,
    paths: { source: "server/src", packages: null },
    workspacePackages: [{ name: "@fixture/other", root: "packages/other" }],
  } } };
}

afterAll(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const generatedXstateFixture = fixture();

describe("no-internal-namespace-imports", () => {
  ruleTester.run("no-internal-namespace-imports", eslintRule(noInternalNamespaceImports), {
    valid: [
      {
        name: "allows external and unresolved namespaces",
        ...fixture(),
        code: "import type * as zod from 'zod';\nimport * as missing from './missing.ts';",
      },
    ],
    invalid: [
      {
        name: "checks sibling workspace packages while linting only a server",
        ...serverFixture(),
        code: "import type * as api from '@fixture/other';",
        errors: [{ messageId: "internalNamespaceImport", data: { source: "@fixture/other", localName: "api" } }],
      },
      {
        name: "reports runtime and type namespace imports within the same package owner",
        ...fixture(),
        code: "import * as internal from './internal.ts';\nimport type * as Contracts from './internal.ts';\nimport * as other from '@fixture/other';",
        errors: [
          { messageId: "internalNamespaceImport", data: { source: "./internal.ts", localName: "internal" } },
          { messageId: "internalNamespaceImport", data: { source: "./internal.ts", localName: "Contracts" } },
          { messageId: "internalNamespaceImport", data: { source: "@fixture/other", localName: "other" } },
        ],
      },
    ],
  });
});

describe("no-internal-import-aliases", () => {
  ruleTester.run("no-internal-import-aliases", eslintRule(noInternalImportAliases), {
    valid: [
      {
        name: "allows bindings required by default, reserved and non-identifier export names",
        ...fixture(),
        code: `import { default as handler, class as kind, "not-an-identifier" as label } from './internal.ts';`,
      },
      {
        name: "allows unchanged imported names and aliases from external modules",
        ...fixture(),
        code: "import { run as run } from './internal.ts';\nimport { z as schema } from 'zod';",
      },
      {
        name: "keeps the generated XState example's injected default effect under its canonical import name",
        ...generatedXstateFixture,
        filename: generatedXstateFixture.filename.replace(/\.ts$/, ".tsx"),
        code: xstateCompositionProviderSource("orders", "./internal.ts", "./internal.ts", "./internal.ts", "./internal.ts"),
      },
    ],
    invalid: [
      {
        name: "reports a quoted identifier alias even alongside a mandatory alias",
        ...fixture(),
        code: `import { "run" as execute, default as handler } from './internal.ts';`,
        errors: [{ messageId: "internalImportAlias", data: { source: "./internal.ts", symbol: "run", localName: "execute" } }],
      },
      {
        name: "uses the resolved owner for aliases unrelated to the package name",
        ...serverFixture(),
        code: "import { other as renamed } from '@alias/other';",
        errors: [{ messageId: "internalImportAlias", data: { source: "@alias/other", symbol: "other", localName: "renamed" } }],
      },
      {
        name: "reports runtime and both type alias forms for an internal module",
        ...fixture(),
        code: "import { run as execute } from './internal.ts';\nimport type { Options as Settings } from './internal.ts';\nimport { type Options as Config } from './internal.ts';\nimport { other as alias } from '@fixture/other';",
        errors: [
          { messageId: "internalImportAlias", data: { source: "./internal.ts", symbol: "run", localName: "execute" } },
          { messageId: "internalImportAlias", data: { source: "./internal.ts", symbol: "Options", localName: "Settings" } },
          { messageId: "internalImportAlias", data: { source: "./internal.ts", symbol: "Options", localName: "Config" } },
          { messageId: "internalImportAlias", data: { source: "@fixture/other", symbol: "other", localName: "alias" } },
        ],
      },
    ],
  });
});
