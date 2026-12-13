/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-public-entrypoint-only
 * @targets package:analyzer
 * @scenario public entrypoint only
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: public entrypoint only
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import publicEntrypointOnly from "#src/features/analysis/infrastructure/eslint/rules/architecture/public-entrypoint-only.js";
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
      tests: "tests",
    },
    testing: {
      roots: [{ path: "tests", ownership: "mirrored" }],
    },
  },
};

const canvasComponent = fixture(
  "src",
  "features",
  "canvas",
  "components",
  "Toolbar.tsx",
);
const layersComponent = fixture(
  "src",
  "features",
  "layers",
  "components",
  "LayersToolbar.tsx",
);
const appFile = fixture("src", "app", "AppShell.tsx");
const canvasIndex = fixture("src", "features", "canvas", "index.ts");
const mirroredCanvasTest = fixture("tests", "canvas", "canvasFrame.test.ts");

const error = { message: /BOUNDARY-007: Cross-module deep import is forbidden/ };

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run("public-entrypoint-only", eslintRule(publicEntrypointOnly), {
  valid: [
    {
      name: "allows a local require function receiving a path-shaped string",
      code: 'function require(value: string): string { return value; } const label = require("@/features/canvas/domain/canvasFrame.js");',
      filename: layersComponent,
      settings,
    },
    {
      name: "allows a CommonJS public entrypoint",
      code: 'const canvas = require("@/features/canvas/index.js");',
      filename: layersComponent,
      settings,
    },
    {
      name: "allows a same-feature internal import",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: canvasComponent,
      settings,
    },
    {
      name: "allows an external consumer to use the public index",
      code: 'import { canvasFrame } from "@/features/canvas/index.js"',
      filename: appFile,
      settings,
    },
    {
      name: "allows a cross-feature public index import",
      code: 'import { canvasFrame } from "@/features/canvas/index.js"',
      filename: layersComponent,
      settings,
    },
    {
      name: "allows imports into a feature without an existing entrypoint",
      code: 'import { privateValue } from "@/features/empty/domain/private.js"',
      filename: appFile,
      settings,
    },
    {
      name: "allows a configured testing entrypoint",
      code: 'import { canvasFrame } from "@/features/canvas/testing.js"',
      filename: appFile,
      settings,
      options: [{ entrypoints: ["index.ts", "testing.ts"] }],
    },
    {
      name: "allows a mirrored test to import its feature internals",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: mirroredCanvasTest,
      settings,
    },
    {
      name: "allows the public index to export an internal module",
      code: 'export { canvasFrame } from "./domain/canvasFrame.js"',
      filename: canvasIndex,
      settings,
    },
  ],
  invalid: [
    ...[
      'const canvas = require("@/features/canvas/domain/canvasFrame.js");',
      'import canvas = require("@/features/canvas/domain/canvasFrame.js");',
    ].map((code) => ({ code, filename: layersComponent, settings, errors: [error] })),
    {
      name: "rejects a cross-feature deep import",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "rejects a deep import from outside the feature tree",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: appFile,
      settings,
      errors: [error],
    },
    {
      name: "rejects a type-only cross-feature deep import",
      code: 'import type { CanvasFrame } from "@/features/canvas/domain/canvasTypes.js"',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "rejects a cross-feature deep re-export",
      code: 'export { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "rejects a literal dynamic cross-feature deep import",
      code: 'await import("@/features/canvas/domain/canvasFrame.js")',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "rejects a TypeScript import type into another feature internal",
      code:
        'type Canvas = import("@/features/canvas/domain/canvasTypes.js").CanvasType',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "resolves a .js specifier to a feature .jsx source",
      code: 'import { Legacy } from "@/features/canvas/components/Legacy.js"',
      filename: layersComponent,
      settings,
      errors: [error],
    },
  ],
});
