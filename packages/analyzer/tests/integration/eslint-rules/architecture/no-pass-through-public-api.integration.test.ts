/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-no-pass-through-public-api
 * @targets package:analyzer
 * @scenario observes a changed target in a later lint run
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: observes a changed target in a later lint run
 */

import fs from "node:fs";
import path from "node:path";

import { Linter, RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import rule from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { eslintRule, eslintPlugin } from "../eslint-compat.js";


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

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

describe("no-pass-through-public-api resolver cache lifetime", () => {
  it("observes a changed target in a later lint run", () => {
    const root = fs.mkdtempSync(path.join(
      process.cwd(),
      "packages/analyzer/tests/.no-pass-through-",
    ));
    const featureRoot = path.join(root, "src", "features", "demo");
    const indexPath = path.join(featureRoot, "index.ts");
    const applicationPath = path.join(featureRoot, "application", "foo.ts");
    const domainPath = path.join(featureRoot, "domain", "foo.ts");
    fs.mkdirSync(path.dirname(applicationPath), { recursive: true });
    fs.mkdirSync(path.dirname(domainPath), { recursive: true });
    fs.writeFileSync(indexPath, "export { foo } from './application/foo.js'\n");
    fs.writeFileSync(applicationPath, "export { foo } from '../domain/foo.js'\n");
    fs.writeFileSync(domainPath, "export const foo = 1\n");

    try {
      const linter = new Linter();
      const config = (): Linter.Config => ({
        files: ["**/*.ts"],
        languageOptions: {
          ecmaVersion: "latest",
          parser: tseslint.parser,
          sourceType: "module",
        },
        plugins: { local: eslintPlugin({ "no-pass-through-public-api": rule }) },
        rules: { "local/no-pass-through-public-api": "error" },
        settings: {
          monoatlas: {
            root,
            paths: { source: "src", features: "src/features" },
            resolverContext: createResolverContext(),
          },
        },
      });
      const lint = () => linter.verify(fs.readFileSync(indexPath, "utf8"), [config()], { filename: indexPath });

      const firstMessages = lint();
      expect(firstMessages, JSON.stringify(firstMessages)).toHaveLength(1);
      expect(firstMessages[0]).toMatchObject({ messageId: "passThrough" });
      fs.writeFileSync(applicationPath, "import * as ns from '../domain/foo.js'; export const foo = ns.foo;");
      const forwarded = lint();
      expect(forwarded).toHaveLength(1);
      expect(forwarded[0].message).toContain("application/foo.ts");
      expect(forwarded[0].message).toContain("domain/foo.ts");
      fs.writeFileSync(applicationPath, "export const foo = 1\n");
      expect(lint()).toEqual([]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

ruleTester.run("no-pass-through-public-api", eslintRule(rule), {
  valid: [
    {
      name: "allows a direct Domain public API export",
      code: "export { foo } from './domain/foo.js'\n",
      filename: featureIndex("direct"),
    },
    {
      name: "allows a real Application operation",
      code: "export { importFoo } from './application/importFoo.js'\n",
      filename: featureIndex("real-application"),
    },
    {
      name: "allows a real Composition capability",
      code: "export { service } from './composition/service.js'\n",
      filename: featureIndex("real-composition"),
    },
    {
      name: "does not report a cycle that cannot be traced deterministically",
      code: "export { foo } from './application/a.js'\n",
      filename: featureIndex("cycle"),
    },
    {
      name: "does not lint an internal Application barrel by itself",
      code: "export { createFoo } from './createFoo.js'\n",
      filename: path.join(
        fixtureRoot,
        "src",
        "features",
        "internal-barrel",
        "application",
        "index.ts",
      ),
    },
    {
      name: "does not guess which conflicting export-star provides a symbol",
      code: "export { foo } from './application/index.js'\n",
      filename: featureIndex("ambiguous"),
    },
  ],
  invalid: [
    {
      name: "reports a direct Application-to-Domain pass-through",
      code: "export { foo } from './application/foo.js'\n",
      filename: featureIndex("direct"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "tracks renamed exports",
      code: "export { publicFoo } from './application/foo.js'\n",
      filename: featureIndex("alias"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "publicFoo",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "tracks a multi-level Application barrel",
      code: "export { foo } from './application/index.js'\n",
      filename: featureIndex("barrel"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports a deterministic export-star pass-through",
      code: "export * from './application/foo.js'\n",
      filename: featureIndex("export-all"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "*",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports an import-and-export pass-through",
      code: "export { foo } from './application/foo.js'\n",
      filename: featureIndex("import-export"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports a root import-and-export pass-through",
      code: ["import { foo } from './domain/foo.js'", "export { foo }"].join(
        "\n",
      ),
      filename: featureIndex("direct"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "index.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports a const alias assignment pass-through",
      code: "export { foo } from './application/foo.js'\n",
      filename: featureIndex("alias-assignment"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "application/foo.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports a root const alias assignment pass-through",
      code: [
        "import { foo as sourceFoo } from './domain/foo.js'",
        "export const foo = sourceFoo",
      ].join("\n"),
      filename: featureIndex("direct"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "index.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
    {
      name: "reports fake Composition forwarding from Infrastructure",
      code: "export { localSchemaApi } from './composition/localSchemaApi.js'\n",
      filename: featureIndex("fake-composition"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "localSchemaApi",
            passThroughFile: "composition/localSchemaApi.ts",
            sourceFile: "infrastructure/browser/localSchemaApi.ts",
          },
        },
      ],
    },
    {
      name: "reports the deepest deterministic multi-hop forwarding layer",
      code: "export { foo } from './application/forwardingA.js'\n",
      filename: featureIndex("multi-hop"),
      errors: [
        {
          messageId: "passThrough",
          data: {
            symbol: "foo",
            passThroughFile: "application/forwardingB.ts",
            sourceFile: "domain/foo.ts",
          },
        },
      ],
    },
  ],
});
