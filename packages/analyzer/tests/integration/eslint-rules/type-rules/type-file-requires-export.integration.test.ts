/*
 * @scenario-id monoatlas-analyzer-eslint-rules-types-type-file-requires-export
 * @targets package:analyzer
 * @scenario type file requires export
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: type file requires export
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, it } from "vitest";

import typeFileRequiresExport from "#src/features/analysis/infrastructure/eslint/rules/type-rules/type-file-requires-export.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixture = (...parts: string[]) => fixturePath("eslint-rules", "type-policy", ...parts);
const scaffoldRoot = "/tmp/monoatlas-type-file-scaffold";
const dtoScaffold = (feature: string) =>
  `${scaffoldRoot}/src/features/${feature}/infrastructure/api/dto/transport.types.ts`;
const scaffoldSettings = (selection: { excluded: { nodeId: string; owner: string }[]; examples: string[] } = { excluded: [], examples: [] }) => ({
  monoatlas: {
    root: scaffoldRoot,
    paths: { source: "src", features: "src/features", packages: null, tests: null },
    architecture: {
      version: 2,
      extensions: { "backend-integration": true },
      decisions: { "api-contracts": "dto" },
    },
    scaffolding: { version: 1, selection },
  },
});

const ruleTesterOptions = {
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
};

const ruleTester = new RuleTester(ruleTesterOptions);
ruleTester.run(
  "type-file-requires-export",
  eslintRule(typeFileRequiresExport),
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
        name: "accepts a comment-only selected base type file",
        code: "/** Define transport contracts when endpoints are known. */",
        filename: dtoScaffold("orders"),
        settings: scaffoldSettings(),
      },
      {
        name: "accepts a comment-only declared starter file regardless of seed exclusion",
        code: "/** Define transport contracts when endpoints are known. */",
        filename: dtoScaffold("orders"),
        settings: scaffoldSettings({ excluded: [{ nodeId: "feature.api-dto", owner: "orders" }], examples: [] }),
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
      {
        name: "still rejects an ordinary empty dedicated type file",
        code: "// no declarations yet",
        filename: fixture("contracts.types.ts"),
        errors: [{ messageId: "missingTypeExport" }],
      },
      {
        name: "still rejects code without a public type export in a base file",
        code: "interface Internal {}",
        filename: dtoScaffold("orders"),
        settings: scaffoldSettings(),
        errors: [{ messageId: "missingTypeExport" }],
      },
    ],
  },
);
