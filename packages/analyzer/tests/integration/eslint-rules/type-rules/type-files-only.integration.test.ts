/*
 * @scenario-id monoatlas-analyzer-eslint-rules-types-type-files-only
 * @targets package:analyzer
 * @scenario type files only
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: type files only
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import typeFilesOnly from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-files-only.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixture = (...parts: string[]) => fixturePath("eslint-rules", "type-policy", ...parts);

const ruleTesterOptions = {
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
};

const ruleTester = new RuleTester(ruleTesterOptions);
ruleTester.run("type-files-only", eslintRule(typeFilesOnly), {
  valid: [
    {
      name: "allows type declarations and type-only imports/exports",
      code: [
        "import type { Source } from './source.js'",
        "type Internal = { source: Source }",
        "export interface Public { value: Internal }",
        "export type { Other } from './other.js'",
      ].join("\n"),
      filename: fixture("contracts.types.ts"),
    },
    {
      name: "allows a type-only barrel in a types tree",
      code: "export type { Public } from './public.js'",
      filename: fixture("types", "index.ts"),
    },
    {
      name: "allows an explicitly type-only export specifier",
      code: "export { type Public } from './public.js'",
      filename: fixture("types", "index.ts"),
    },
    {
      name: "allows imports whose every binding is explicitly type-only",
      code: [
        "import { type Source, type Metadata } from './source.js'",
        "export interface Public { source: Source; metadata: Metadata }",
      ].join("\n"),
      filename: fixture("contracts.types.ts"),
    },
    {
      name: "allows an empty module export marker",
      code: "export {}",
      filename: fixture("types", "index.ts"),
    },
    {
      name: "does not classify a declaration file as a dedicated implementation type file",
      code: "declare const runtimeValue: string",
      filename: fixture("types", "ambient.d.ts"),
    },
  ],
  invalid: [
    {
      name: "enforces the same type-only contract in namespaced example files",
      code: "export const DEFAULT_STATE = {}",
      filename: fixture("_cart.types.example.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects runtime values",
      code: "export const DEFAULT_STATE = {}",
      filename: fixture("contracts.types.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects functions",
      code: "export function createValue() { return {} }",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects classes",
      code: "export class Value {}",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects enums",
      code: "export enum Status { Ready }",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects runtime imports",
      code: "import { createValue } from './value.js'",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects a mixed import containing a runtime binding",
      code: "import { type Value, createValue } from './value.js'",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects runtime re-exports",
      code: "export { createValue } from './value.js'",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects side effects",
      code: "console.log('value')",
      filename: fixture("types", "contracts.ts"),
      errors: [{ messageId: "runtimeConstruct" }],
    },
    {
      name: "rejects ambient runtime values",
      code: "declare const value: string\ndeclare function createValue(): void\ndeclare class RuntimeValue {}",
      filename: fixture("types", "contracts.ts"),
      errors: 3,
    },
  ],
});
