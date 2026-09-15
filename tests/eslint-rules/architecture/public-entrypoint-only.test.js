import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import publicEntrypointOnly from "@/eslint-rules/public-entrypoint-only.js";
import { fixturePath } from "@tests/support/fixture-path.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const projectRoot = fixturePath("eslint-rules", "reference-policies");
const fixture = (...parts) => fixturePath("eslint-rules", "reference-policies", ...parts);
const settings = {
  repoatlas: {
    root: projectRoot,
    alias: "@",
    paths: {
      source: "src",
      features: "src/features",
      packages: null,
      tests: "tests",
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
const mirroredLayersTest = fixture("tests", "layers", "canvasFrame.test.ts");

const error = { message: /ARCH-007: Cross-module deep import is forbidden/ };

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run("public-entrypoint-only", publicEntrypointOnly, {
  valid: [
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
      options: [{ allowMirroredTestInternals: true }],
    },
    {
      name: "allows the public index to export an internal module",
      code: 'export { canvasFrame } from "./domain/canvasFrame.js"',
      filename: canvasIndex,
      settings,
    },
  ],
  invalid: [
    {
      name: "rejects a cross-feature deep import",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: layersComponent,
      settings,
      errors: [error],
    },
    {
      name: "rejects a mirrored test importing another feature internals",
      code: 'import { canvasFrame } from "@/features/canvas/domain/canvasFrame.js"',
      filename: mirroredLayersTest,
      settings,
      options: [{ allowMirroredTestInternals: true }],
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
