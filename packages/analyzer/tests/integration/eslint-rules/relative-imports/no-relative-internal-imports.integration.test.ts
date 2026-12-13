/*
 * @scenario-id monoatlas-analyzer-eslint-rules-relative-imports-no-relative-internal-imports
 * @targets package:analyzer
 * @scenario uses each application's explicit IMPORT-002 canonicalAlias option
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: uses each application's explicit IMPORT-002 canonicalAlias option
 */

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

import { createConfig } from "#src/features/analysis/composition/operations/create-config.js";
import noRelativeInternalImports from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import { fixturePath } from "#tests/support/fixture-path.js";

import { explicitFixtureConfig } from "../../../../../../tests/support/explicit-fixture-config.js";
import { eslintRule } from "../eslint-compat.js";


RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const ruleTester = new RuleTester({
  languageOptions: {
    ecmaVersion: "latest",
    parser: tseslint.parser,
    sourceType: "module",
  },
});

const projectRoot = fixturePath("eslint-rules", "reference-policies");
const fixture = (...parts: string[]) => fixturePath("eslint-rules", "reference-policies", ...parts);
const projectSettings = {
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
const packageSettings = {
  monoatlas: {
    ...projectSettings.monoatlas,
    paths: { ...projectSettings.monoatlas.paths, packages: "packages" },
  },
};

ruleTester.run("no-relative-internal-imports", eslintRule(noRelativeInternalImports), {
  valid: [
    {
      name: "allows a same-feature relative import in allow-within-module mode",
      code: 'import { canvasFrame } from "../domain/canvasFrame.js"',
      filename: fixture(
        "src",
        "features",
        "canvas",
        "components",
        "Toolbar.tsx",
      ),
      settings: projectSettings,
      options: [
        { canonicalAlias: "@", relativePolicy: "allow-within-module" },
      ],
    },
    {
      name: "allows a same-package relative import in allow-within-module mode",
      code: 'import { theme } from "./theme.js"',
      filename: fixture("packages", "ui", "src", "button.ts"),
      settings: packageSettings,
      options: [
        { canonicalAlias: "@", relativePolicy: "allow-within-module" },
      ],
    },
    { name: "canonical alias", code: 'import { x } from "@/feature/x"' },
    { name: "external package", code: 'import { x } from "react"' },
    {
      name: "scoped package is not the canonical alias",
      code: 'import { x } from "@tanstack/react-query"',
    },
    { name: "platform module", code: 'import path from "node:path"' },
    {
      name: "type-only canonical import",
      code: 'import type { X } from "@/feature/x"',
    },
    {
      name: "canonical re-export",
      code: 'export { x } from "@/feature/x"',
    },
    {
      name: "canonical dynamic import",
      code: 'await import("@/feature/x")',
    },
    {
      name: "non-static dynamic import",
      code: "await import(moduleName)",
    },
    {
      name: "template without a statically relative prefix",
      code: "await import(`${prefix}/module.js`)",
    },
    { name: "dot-prefixed package name", code: 'import x from ".package"' },
    { name: "three-dot specifier", code: 'import x from ".../module"' },
    {
      name: "custom canonical alias",
      code: 'import x from "~app/module"',
      options: [{ canonicalAlias: "~app" }],
    },
    {
      name: "unresolved relative import is inconclusive in allow-within-module mode",
      code: 'import x from "./missing.js"',
      filename: fixture(
        "src",
        "features",
        "canvas",
        "components",
        "Toolbar.tsx",
      ),
      settings: projectSettings,
      options: [
        { canonicalAlias: "@", relativePolicy: "allow-within-module" },
      ],
    },
  ],
  invalid: [
    {
      name: "rejects a relative import between different packages in allow-within-module mode",
      code: 'import { theme } from "../../other/src/theme.js"',
      filename: fixture("packages", "ui", "src", "button.ts"),
      settings: packageSettings,
      options: [
        { canonicalAlias: "@", relativePolicy: "allow-within-module" },
      ],
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "rejects a cross-feature relative import in allow-within-module mode",
      code: 'import { canvasFrame } from "../../canvas/domain/canvasFrame.js"',
      filename: fixture(
        "src",
        "features",
        "layers",
        "components",
        "LayersToolbar.tsx",
      ),
      settings: projectSettings,
      options: [
        { canonicalAlias: "@", relativePolicy: "allow-within-module" },
      ],
      errors: [
        {
          messageId: "relativeSpecifier",
          data: {
            canonicalAlias: "@/",
            specifier: "../../canvas/domain/canvasFrame.js",
          },
        },
      ],
    },
    {
      name: "same-directory import",
      code: 'import { x } from "./x"',
      errors: [
        {
          messageId: "relativeSpecifier",
          data: { canonicalAlias: "@/", specifier: "./x" },
          type: "Literal",
        },
      ],
    },
    {
      name: "parent import",
      code: 'import { x } from "../x"',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "bare dot and dot-dot specifiers",
      code: 'import here from "."; import parent from ".."',
      errors: 2,
    },
    {
      name: "deep relative import",
      code: 'import { x } from "../../../shared/x"',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "type-only relative import",
      code: 'import type { X } from "./x"',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "named and wildcard relative re-exports",
      code: 'export { x } from "./x"; export * from "../all"',
      errors: 2,
    },
    {
      name: "type-only relative re-export",
      code: 'export type { X } from "../types"',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "side-effect import",
      code: 'import "./setup"',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "literal dynamic import",
      code: 'await import("../heavy-module")',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "static template dynamic import",
      code: "await import(`../heavy-module`)",
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "interpolated template with relative prefix",
      code: "await import(`../locales/${locale}.ts`)",
      errors: [
        {
          messageId: "relativeSpecifier",
          data: {
            canonicalAlias: "@/",
            specifier: "../locales/${locale}.ts",
          },
        },
      ],
    },
    {
      name: "TypeScript import type expression",
      code: 'type Lazy = import("./lazy").Lazy',
      errors: [{ messageId: "relativeSpecifier" }],
    },
    {
      name: "configured alias appears in the diagnostic",
      code: 'import x from "./x"',
      options: [{ canonicalAlias: "~app/" }],
      errors: [
        {
          messageId: "relativeSpecifier",
          data: { canonicalAlias: "~app/", specifier: "./x" },
        },
      ],
    },
  ],
});

describe("application-scoped canonical import guidance", () => {
  it("uses each application's explicit IMPORT-002 canonicalAlias option", () => {
    const config = explicitFixtureConfig({
      alias: "@",
      applications: {
        client: { kind: "react-client", root: "apps/client", rules: {
          "IMPORT-002": { enabled: true, severity: null, exceptions: [], options: { canonicalAlias: "@client" } },
        } },
        admin: { kind: "react-client", root: "apps/admin", rules: {
          "IMPORT-002": { enabled: true, severity: null, exceptions: [], options: { canonicalAlias: "@admin" } },
        } },
      },
    });
    const optionFor = (applicationId: string) => {
      const setting = createConfig({ config, applicationId })
      .find((entry) => entry.rules?.["internal-import-alias/no-relative-imports"])
      ?.rules?.["internal-import-alias/no-relative-imports"];
      if (!Array.isArray(setting)) throw new Error("Missing alias configuration");
      const options = setting[1];
      if (!options || typeof options !== "object" || !("canonicalAlias" in options)) throw new Error("Missing canonical alias");
      return options.canonicalAlias;
    };

    expect(optionFor("client")).toBe("@client");
    expect(optionFor("admin")).toBe("@admin");
  });
});
