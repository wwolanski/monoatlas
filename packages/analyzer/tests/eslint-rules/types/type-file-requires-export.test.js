import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import typeFileRequiresExport from "@/eslint-rules/types/type-file-requires-export.js";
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

new RuleTester(ruleTesterOptions).run(
  "type-file-requires-export",
  typeFileRequiresExport,
  {
    valid: [
      {
        name: "accepts an exported type alias",
        code: "export type Public = {}",
        filename: fixture("contracts.types.ts"),
      },
      {
        name: "accepts an exported interface with a private helper",
        code: "type Internal = {}\nexport interface Public { value: Internal }",
        filename: fixture("contracts.types.ts"),
      },
      {
        name: "accepts a type-only barrel",
        code: "export type { Public } from './public.js'",
        filename: fixture("types", "index.ts"),
      },
      {
        name: "accepts a type-only export specifier barrel",
        code: "export { type Public } from './public.js'",
        filename: fixture("types", "index.ts"),
      },
      {
        name: "accepts a type-only export star",
        code: "export type * from './public.js'",
        filename: fixture("types", "index.ts"),
      },
      {
        name: "accepts a locally declared type exported without a type marker",
        code: "type Public = {}\nexport { Public }",
        filename: fixture("contracts.types.ts"),
      },
      {
        name: "accepts a locally declared interface exported without a type marker",
        code: "interface Public {}\nexport { Public }",
        filename: fixture("contracts.types.ts"),
      },
    ],
    invalid: [
      {
        name: "rejects only local declarations",
        code: "type Internal = {}\ninterface AnotherInternal {}",
        filename: fixture("contracts.types.ts"),
        errors: [{ messageId: "missingTypeExport" }],
      },
      {
        name: "rejects an empty barrel",
        code: "export {}",
        filename: fixture("types", "index.ts"),
        errors: [{ messageId: "missingTypeExport" }],
      },
    ],
  },
);
