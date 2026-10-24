import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import noTypesTypesFile from "@/infrastructure/eslint/rules/types/no-types-types-file.js";
import { fixturePath } from "@tests/support/fixture-path.js";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixture = (...parts) => fixturePath("eslint-rules", "type-policy", ...parts);

const ruleTesterOptions = {
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
};

new RuleTester(ruleTesterOptions).run("no-types-types-file", noTypesTypesFile, {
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
