/*
 * @scenario-id monoatlas-analyzer-eslint-rules-tests-test-module-boundary
 * @targets package:analyzer
 * @scenario test module boundary
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: test module boundary
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import testModuleBoundary from "#src/features/analysis/infrastructure/eslint/rules/tests/test-module-boundary.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const projectRoot = fixturePath("eslint-rules", "reference-policies");
const fixture = (...parts: string[]) =>
  fixturePath("eslint-rules", "reference-policies", ...parts);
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

const error = {
  message: /TEST-001: A module-owned test must not deep-import another module's private implementation/,
};

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

ruleTester.run("test-module-boundary", eslintRule(testModuleBoundary), {
  valid: [
    {
      name: "allows a mirrored test to import owning feature internals",
      code: 'import "@/features/canvas/domain/canvasFrame.js"',
      filename: fixture("tests", "canvas", "canvasFrame.test.ts"),
      settings,
    },
    {
      name: "allows another feature public entrypoint",
      code: 'import "@/features/canvas/index.js"',
      filename: fixture("tests", "layers", "layer.test.ts"),
      settings,
    },
    {
      name: "does not claim external integration tests",
      code: 'import "@/features/canvas/domain/canvasFrame.js"',
      filename: fixture("tests", "integration", "canvas.test.ts"),
      settings,
    },
  ],
  invalid: [
    {
      name: "rejects a foreign private import when the target feature has no public entrypoint",
      code: 'import "@/features/empty/domain/private.js"',
      filename: fixture("tests", "layers", "layer.test.ts"),
      settings,
      errors: [error],
    },
    {
      name: "rejects a mirrored test importing foreign feature internals",
      code: 'import "@/features/canvas/domain/canvasFrame.js"',
      filename: fixture("tests", "layers", "layer.test.ts"),
      settings,
      errors: [error],
    },
  ],
});
