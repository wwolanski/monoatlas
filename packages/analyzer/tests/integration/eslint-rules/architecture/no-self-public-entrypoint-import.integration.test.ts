/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-no-self-public-entrypoint-import
 * @targets package:analyzer
 * @scenario no self public entrypoint import
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: no self public entrypoint import
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import noSelfPublicEntrypointImport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js";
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
const noFeaturesSettings = {
  monoatlas: {
    root: projectRoot,
    alias: "@",
    paths: {
      source: "src",
      features: null,
      packages: null,
      tests: null,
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
const canvasTest = fixture(
  "src",
  "features",
  "canvas",
  "components",
  "Toolbar.test.tsx",
);
const layersComponent = fixture(
  "src",
  "features",
  "layers",
  "components",
  "LayersToolbar.tsx",
);
const appFile = fixture("src", "app", "AppShell.tsx");

const error = { message: /BOUNDARY-016: Module code must not import through its own public entrypoint/ };

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run(
  "no-self-public-entrypoint-import",
  eslintRule(noSelfPublicEntrypointImport),
  {
    valid: [
      {
        name: "allows a direct internal import",
        code: 'import { canvasFrame } from "../domain/canvasFrame.js"',
        filename: canvasComponent,
        settings,
      },
      {
        name: "allows an external consumer to import another feature entrypoint",
        code: 'import { canvasFrame } from "@/features/canvas/index.js"',
        filename: layersComponent,
        settings,
      },
      {
        name: "does not apply when no feature root is configured",
        code: 'import { canvasFrame } from "@/features/canvas/index.js"',
        filename: appFile,
        settings: noFeaturesSettings,
      },
      {
        name: "allows a public entrypoint to re-export an internal module",
        code: 'export { canvasFrame } from "./domain/canvasFrame.js"',
        filename: fixture("src", "features", "canvas", "index.ts"),
        settings,
      },
      {
        name: "does not treat one public entrypoint as internal module code",
        code: 'import { canvasFrame } from "./testing.js"',
        filename: fixture("src", "features", "canvas", "index.ts"),
        settings,
        options: [{ entrypoints: ["index.ts", "testing.ts"] }],
      },
    ],
    invalid: [
      {
        name: "rejects an alias self-import of index.js",
        code: 'import { canvasFrame } from "@/features/canvas/index.js"',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a relative self-import of index.js",
        code: 'import { canvasFrame } from "../index.js"',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a type-only self-import",
        code: 'import type { CanvasFrame } from "@/features/canvas/index.js"',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a self re-export",
        code: 'export { canvasFrame } from "@/features/canvas/index.js"',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a literal dynamic self-import",
        code: 'await import("@/features/canvas/index.js")',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a TypeScript import type expression",
        code: 'type Canvas = import("../index.js").CanvasFrame',
        filename: canvasComponent,
        settings,
        errors: [error],
      },
      {
        name: "rejects a custom testing.ts self-entrypoint",
        code: 'import { canvasFrame } from "@/features/canvas/testing.js"',
        filename: canvasComponent,
        settings,
        options: [{ entrypoints: ["index.ts", "testing.ts"] }],
        errors: [{ message: /BOUNDARY-016:/ }],
      },
      {
        name: "rejects an ordinary colocated test self-import",
        code: 'import { canvasFrame } from "@/features/canvas/index.js"',
        filename: canvasTest,
        settings,
        errors: [error],
      },
    ],
  },
);
