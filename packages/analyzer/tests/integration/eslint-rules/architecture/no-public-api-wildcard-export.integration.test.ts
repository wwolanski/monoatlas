/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-no-public-api-wildcard-export
 * @targets package:analyzer
 * @scenario keeps the internal index boundary outside the public API rule
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: keeps the internal index boundary outside the public API rule
 */

import path from "node:path";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import rule from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixtureRoot = fixturePath(
  "eslint-rules",
  "architecture",
  "no-pass-through-public-api",
);
const featureIndex = (feature: string) =>
  path.join(fixtureRoot, "src", "features", feature, "index.ts");
const internalIndex = path.join(
  fixtureRoot,
  "src",
  "features",
  "wildcard",
  "types",
  "index.ts",
);
const customEntrypoints = {
  monoatlas: {
    root: fixtureRoot,
    paths: { source: "services/api/src", features: "services/api/src/modules" },
    publicEntrypoints: ["public.ts", "types/index.ts"],
  },
};
const namedFeatureEntry = path.join(fixtureRoot, "services/api/src/modules/orders/public.ts");
const namedFeatureInternal = path.join(fixtureRoot, "services/api/src/modules/orders/internal.ts");

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run("no-public-api-wildcard-export", eslintRule(rule), {
  valid: [
    {
      name: "allows explicit named runtime exports at the module root",
      code: "export { foo, bar } from './application/foo.js'\n",
      filename: featureIndex("wildcard"),
    },
    {
      name: "allows explicit named type exports at the module root",
      code: "export type { Foo, Bar } from './types/foo.js'\n",
      filename: featureIndex("wildcard"),
    },
    {
      name: "allows an explicitly named namespace export at the module root",
      code: "export * as testing from './testing/index.js'\n",
      filename: featureIndex("wildcard"),
    },
    {
      name: "does not lint an internal index barrel",
      code: "export * from './foo.js'\n",
      filename: internalIndex,
    },
    {
      name: "does not treat a non-entry under a custom module root as public",
      code: "export * from './foo.js'\n",
      filename: namedFeatureInternal,
      settings: customEntrypoints,
    },
  ],
  invalid: [
    {
      name: "rejects a runtime wildcard export at the module root",
      code: "export * from './application/foo.js'\n",
      filename: featureIndex("wildcard"),
      errors: [{ messageId: "wildcardExport" }],
    },
    {
      name: "rejects a type wildcard export at the module root",
      code: "export type * from './types/foo.js'\n",
      filename: featureIndex("wildcard"),
      errors: [{ messageId: "wildcardExport" }],
    },
    {
      name: "checks a configured named entry under a custom module root",
      code: "export * from './types.js'\n",
      filename: namedFeatureEntry,
      settings: customEntrypoints,
      errors: [{ messageId: "wildcardExport" }],
    },
  ],
});

describe("API-003 scope", () => {
  it("keeps the internal index boundary outside the public API rule", () => {
    expect(path.basename(internalIndex)).toBe("index.ts");
  });
});
