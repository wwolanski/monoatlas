/*
 * @scenario-id monoatlas-analyzer-eslint-rules-types-no-types-types-file
 * @targets package:analyzer
 * @scenario no types types file
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: no types types file
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import noTypesTypesFile from "#src/features/analysis/infrastructure/eslint/rules/type-rules/no-types-types-file.js";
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
ruleTester.run("no-types-types-file", eslintRule(noTypesTypesFile), {
  valid: [
    {
      name: "allows semantic names inside types",
      code: "export type Contract = {}",
      filename: fixture("types", "contracts.ts"),
    },
    {
      name: "allows types.ts outside a types tree",
      code: "export type Contract = {}",
      filename: fixture("domain", "types.ts"),
    },
    {
      name: "allows the *.types.ts suffix",
      code: "export type Contract = {}",
      filename: fixture("contracts.types.ts"),
    },
  ],
  invalid: [
    {
      name: "rejects types.ts directly under types",
      code: "export type Contract = {}",
      filename: fixture("types", "types.ts"),
      errors: [{ messageId: "genericTypesFileName" }],
    },
    {
      name: "rejects types.ts at any depth below types",
      code: "export type Contract = {}",
      filename: fixture("types", "api", "types.ts"),
      errors: [{ messageId: "genericTypesFileName" }],
    },
  ],
});
