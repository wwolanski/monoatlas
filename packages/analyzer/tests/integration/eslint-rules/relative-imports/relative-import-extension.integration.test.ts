/*
 * @scenario-id monoatlas-analyzer-eslint-rules-relative-imports-relative-import-extension
 * @targets package:analyzer
 * @scenario relative import extension
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: relative import extension
 */

import path from "node:path";


import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import relativeImportExtension from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const projectRoot = fixturePath("eslint-rules", "reference-policies");
const fixture = (...parts: string[]) => fixturePath("eslint-rules", "reference-policies", ...parts);
const settings = {
  monoatlas: {
    root: projectRoot,
    alias: "@",
    paths: {
      source: "src",
      features: "src/features",
      packages: null,
      tests: null,
    },
  },
};
const extensionOptions = {
  extensionMap: {
    ".ts": ".js",
    ".tsx": ".js",
    ".mts": ".mjs",
    ".cts": ".cjs",
  },
  assetExtensions: "preserve",
};

const tsExtensionRoot = fixturePath("eslint-rules", "ts-extension-imports");
const tsExtensionFile = (name: string) => path.join(tsExtensionRoot, "src", name);
const tsExtensionSettings = { monoatlas: {
  root: tsExtensionRoot,
  alias: "@",
  paths: { source: "src", features: null, packages: null, tests: null },
} };
const tsExtensionRuleTester = (project: string) => new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    parserOptions: { project, tsconfigRootDir: tsExtensionRoot },
    sourceType: "module",
  },
});
const packageImportFile = path.resolve("packages/analyzer/src/features/architecture/domain/consumer-typescript.js");
const packageImportSettings = { monoatlas: {
  root: process.cwd(),
  paths: { source: "packages/analyzer/src", features: null, packages: "packages/analyzer", tests: null },
} };

const domainFile = fixture("src", "features", "canvas", "domain", "canvasTypes.ts");
const componentFile = fixture("src", "features", "canvas", "components", "Toolbar.tsx");

const error = { messageId: "missingExtension" };

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run("relative-import-extension", eslintRule(relativeImportExtension), {
  valid: [
    {
      name: "accepts .js addressing a .ts source file",
      code: 'import { canvasFrame } from "./canvasFrame.js"',
      filename: domainFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts an alias specifier with the emitted runtime suffix",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts a Node package import with the emitted runtime suffix",
      code: 'import { CONSUMER_TYPESCRIPT_PACKAGE } from "#src/features/architecture/domain/consumer-typescript.js"',
      filename: packageImportFile,
      settings: packageImportSettings,
      options: [extensionOptions],
    },
    {
      name: "accepts package imports without a local file suffix",
      code: 'import value from "react"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts scoped package subpaths",
      code: 'import value from "@scope/package/subpath"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts node builtins",
      code: 'import path from "node:path"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts a non-static dynamic import",
      code: "await import(moduleName)",
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "accepts a dynamic import whose template target is not static",
      code: "await import(`../domain/${moduleName}.js`)",
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "preserves an explicit asset extension before a query",
      code: 'import styles from "../styles.css?inline"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
    {
      name: "preserves an explicit asset extension before a hash",
      code: 'import icon from "../icon.svg#symbol"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
    },
  ],
  invalid: [
    {
      name: "rejects a relative specifier without a suffix",
      code: 'import { canvasFrame } from "./canvasFrame"',
      filename: domainFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects an alias specifier without a suffix",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a Node package import without a suffix",
      code: 'import { CONSUMER_TYPESCRIPT_PACKAGE } from "#src/features/architecture/domain/consumer-typescript"',
      filename: packageImportFile,
      settings: packageImportSettings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a resolvable source with the wrong runtime suffix",
      code: 'import { canvasFrame } from "./canvasFrame.ts"',
      filename: domainFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a directory import that resolves to index.ts",
      code: 'import { canvasFrame } from "../application"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a named re-export without a suffix",
      code: 'export { canvasFrame } from "../domain/canvasFrame"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a wildcard re-export without a suffix",
      code: 'export * from "../domain/canvasFrame"',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a literal dynamic import without a suffix",
      code: 'await import("../domain/canvasFrame")',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects an unresolved import with a trailing dot",
      code: 'import value from "../domain/missing-module."',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
    {
      name: "rejects a TypeScript import type without a suffix",
      code: 'type Canvas = import("../domain/canvasTypes").CanvasType',
      filename: componentFile,
      settings,
      options: [extensionOptions],
      errors: [error],
    },
  ],
});

const importingExtensionsTester = tsExtensionRuleTester("tsconfig.allow-importing-ts-extensions.json");
importingExtensionsTester.run(
  "relative-import-extension with allowImportingTsExtensions",
  eslintRule(relativeImportExtension),
  {
    valid: ["ts", "tsx", "mts", "cts"].map((extension) => ({
      name: `accepts a resolved .${extension} source import when its selected TS program allows source extensions`,
      code: `import { value } from "./source.${extension}"`,
      filename: tsExtensionFile("allowed-consumer.mts"),
      settings: tsExtensionSettings,
      options: [extensionOptions],
    })),
    invalid: [{
      name: "still requires an explicit extension when source extensions are allowed",
      code: 'import { value } from "./source"',
      filename: tsExtensionFile("allowed-consumer.mts"),
      settings: tsExtensionSettings,
      options: [extensionOptions],
      errors: [error],
    }],
  },
);

const emittedExtensionsTester = tsExtensionRuleTester("tsconfig.emitted-import-extensions.json");
emittedExtensionsTester.run(
  "relative-import-extension with emitted Node extensions",
  eslintRule(relativeImportExtension),
  {
    valid: [{
      name: "continues to accept the emitted .mjs specifier for an .mts source",
      code: 'import { value } from "./source.mjs"',
      filename: tsExtensionFile("emitted-consumer.mts"),
      settings: tsExtensionSettings,
      options: [extensionOptions],
    }],
    invalid: [{
      name: "requires the emitted .mjs specifier when allowImportingTsExtensions is disabled",
      code: 'import { value } from "./source.mts"',
      filename: tsExtensionFile("emitted-consumer.mts"),
      settings: tsExtensionSettings,
      options: [extensionOptions],
      errors: [error],
    }],
  },
);
