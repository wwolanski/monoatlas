/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-package-boundaries
 * @targets package:analyzer
 * @scenario discovers deeply nested package manifests deterministically and excludes symlinked directories
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: discovers deeply nested package manifests deterministically and excludes symlinked directories
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";

import noInternalReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { resolveEslintModule } from "#src/features/repository/infrastructure/observation/eslint-module-resolver.js";
import { packageForSpecifier } from "#src/features/repository/infrastructure/observation/package-context.js";
import { scanPackageInventory } from "#src/features/repository/infrastructure/observation/package-inventory.js";

import { eslintRule } from "../eslint-compat.js";

RuleTester.describe = describe;
RuleTester.it = it;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-boundaries-"));
const directory = (name: string) => path.join(root, "packages", name);
for (const [name, dependencies] of [["alpha", {}], ["beta", {}]] as const) {
  fs.mkdirSync(path.join(directory(name), "src", "domain"), { recursive: true });
  fs.mkdirSync(path.join(directory(name), "src", "infrastructure"), { recursive: true });
  fs.writeFileSync(path.join(directory(name), "package.json"), JSON.stringify({
    name: `@example/${name}`,
    imports: { "#src/*": "./src/*" },
    exports: { ".": "./src/index.ts", "./public": "./src/public.ts" },
    dependencies,
  }));
}
fs.writeFileSync(path.join(directory("beta"), "src", "internal.ts"), "export const secret = 1;\n");
fs.writeFileSync(path.join(directory("beta"), "src", "index.ts"), "export const publicValue = 1;\n");
fs.writeFileSync(path.join(directory("beta"), "src", "public.ts"), "export const publicSubpath = 1;\n");
fs.writeFileSync(path.join(directory("alpha"), "src", "infrastructure", "db.ts"), "export const db = 1;\n");
fs.writeFileSync(path.join(directory("alpha"), "src", "domain", "model.ts"), "export const model = 1;\n");
const linkedPackageDirectory = path.join(root, "node_modules", "@example");
fs.mkdirSync(linkedPackageDirectory, { recursive: true });
fs.symlinkSync(directory("beta"), path.join(linkedPackageDirectory, "beta"), "dir");
fs.mkdirSync(path.join(root, "client", "src"), { recursive: true });
const tsconfigPath = path.join(root, "tsconfig.json");
fs.writeFileSync(tsconfigPath, JSON.stringify({
  compilerOptions: {
    baseUrl: ".",
    paths: {
      "@alpha/*": ["packages/alpha/src/*"],
      "@beta/*": ["packages/beta/src/*"],
    },
  },
}));

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const settings = {
  monoatlas: {
    root,
    resolverCacheKey: "package-boundaries-test",
    alias: "@",
    paths: { source: "client/src", features: null, packages: "packages", tests: null },
    packagePolicy: {
      enabled: true,
      defaultLayout: "auto",
      packages: {
        "packages/alpha": { allowedDependencies: [] },
      },
    },
  },
};
const typescriptResolver = createTypeScriptImportResolver({ project: tsconfigPath });
const typescriptAliasSettings = {
  ...settings,
  "import-x/resolver-next": [typescriptResolver],
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-typescript-alias",
  },
};
const symlinkResolvedPackageSettings = {
  ...typescriptAliasSettings,
  monoatlas: {
    ...typescriptAliasSettings.monoatlas,
    resolverCacheKey: "package-boundaries-symlink-resolved-package",
  },
};
const allowedBetaAliasSettings = {
  ...typescriptAliasSettings,
  monoatlas: {
    ...typescriptAliasSettings.monoatlas,
    resolverCacheKey: "package-boundaries-typescript-alias-allowed-beta",
    packagePolicy: {
      ...settings.monoatlas.packagePolicy,
      packages: { "packages/alpha": { allowedDependencies: ["@example/beta"] } },
    },
  },
};
const flatSettings = {
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-flat",
    packagePolicy: { enabled: true, defaultLayout: "flat", packages: {} },
  },
};
const disabledBetaSettings = {
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-disabled",
    packagePolicy: {
      enabled: true,
      defaultLayout: "flat",
      packages: { "packages/beta": { enabled: false } },
    },
  },
};
const tester = new RuleTester({ languageOptions: { parser: tseslint.parser } });

it("discovers deeply nested package manifests deterministically and excludes symlinked directories", () => {
  const nested = directory("deep/a/b/c/d/e/f");
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, "package.json"), JSON.stringify({ name: "@example/deep" }));
  const linkedTarget = path.join(root, "linked-target");
  fs.mkdirSync(linkedTarget);
  fs.writeFileSync(path.join(linkedTarget, "package.json"), JSON.stringify({ name: "@example/linked" }));
  fs.symlinkSync(linkedTarget, directory("linked"), "dir");
  const deepSettings = {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-deep-inventory",
  };

  expect(packageForSpecifier("@example/deep", deepSettings, root)?.relative)
    .toBe("packages/deep/a/b/c/d/e/f");
  expect(packageForSpecifier("@example/linked", deepSettings, root)).toBeNull();
  const packagePaths = scanPackageInventory(root, { scope: "packages" })
    .packages.map((entry) => entry.relative);
  expect(packagePaths).toEqual([...packagePaths].sort());
});

it("reports malformed manifests and duplicate package names instead of skipping or picking one", () => {
  const invalidSettings = {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-invalid-inventory",
  };
  const malformed = directory("malformed");
  fs.mkdirSync(malformed);
  fs.writeFileSync(path.join(malformed, "package.json"), "{");
  expect(() => packageForSpecifier("@example/unknown", invalidSettings, root))
    .toThrow(/Invalid package manifest.*packages\/malformed\/package\.json/);
  fs.rmSync(malformed, { recursive: true, force: true });

  const duplicate = directory("duplicate");
  fs.mkdirSync(duplicate);
  fs.writeFileSync(path.join(duplicate, "package.json"), JSON.stringify({ name: "@example/beta" }));
  expect(() => packageForSpecifier("@example/beta", invalidSettings, root))
    .toThrow(/Duplicate package name "@example\/beta"/);
  fs.rmSync(duplicate, { recursive: true, force: true });
});

const alphaFile = path.join(directory("alpha"), "src", "domain", "service.ts");
const alphaInfrastructureFile = path.join(directory("alpha"), "src", "infrastructure", "service.ts");
const alphaCjsFile = path.join(directory("alpha"), "src", "domain", "service.cjs");
const alphaPackageTestFile = path.join(directory("alpha"), "tests", "ownership.test.ts");
const clientFile = path.join(root, "client", "src", "consumer.ts");
const privateCrossPackageImport = 'import { secret } from "../../../beta/' + 'src/internal.js";';

it("resolves package-name imports through workspace symlinks", () => {
  for (const specifier of ["@example/beta", "@example/beta/public"]) {
    expect(resolveEslintModule({ cwd: root, filename: clientFile, physicalFilename: clientFile, settings: symlinkResolvedPackageSettings }, specifier)).toBeTruthy();
  }
});

tester.run("no-private-package-imports", eslintRule(noPrivatePackageImports), {
  valid: [
    { code: 'import { value } from "@example/beta/public";', filename: clientFile, settings },
    { code: 'import { value } from "@example/beta";', filename: clientFile, settings },
    { code: 'import { value } from "@example/beta";', filename: clientFile, settings: symlinkResolvedPackageSettings },
    { code: 'import { publicSubpath } from "@example/beta/public";', filename: clientFile, settings: symlinkResolvedPackageSettings },
    { code: 'import { value } from "@example/beta";', filename: alphaFile, settings },
    { code: 'import { model } from "@alpha/domain/model";', filename: alphaFile, settings: typescriptAliasSettings },
    { code: 'import { model } from "#src/domain/model.js";', filename: alphaInfrastructureFile, settings },
    { code: 'import { model } from "@alpha/domain/model";', filename: alphaPackageTestFile, settings: typescriptAliasSettings },
    { code: 'import { value } from "@example/beta/public";', filename: alphaPackageTestFile, settings },
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings },
    { code: 'const callback = (require) => require("@example/beta/internal");', filename: alphaCjsFile, settings },
    { code: 'require("typescript");', filename: alphaCjsFile, settings },
    { code: privateCrossPackageImport, filename: alphaFile, settings: disabledBetaSettings },
  ],
  invalid: [
    {
      code: privateCrossPackageImport,
      filename: alphaFile,
      settings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      code: 'import { value } from "@example/beta/internal";',
      filename: clientFile,
      settings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      code: 'import { secret } from "@example/beta/src/internal";',
      filename: clientFile,
      settings: symlinkResolvedPackageSettings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      code: 'import { secret } from "@example/beta/internal";',
      filename: alphaPackageTestFile,
      settings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      // A TypeScript path alias that points at an exported source entrypoint
      // still bypasses package.json#exports and is not a public package import.
      code: 'import { publicSubpath } from "@beta/public";',
      filename: alphaFile,
      settings: typescriptAliasSettings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      code: 'import { secret } from "@beta/internal";',
      filename: alphaFile,
      settings: typescriptAliasSettings,
      errors: [{ messageId: "privatePackageImport" }],
    },
    {
      code: 'const secret = require("@example/beta/internal");',
      filename: alphaCjsFile,
      settings,
      errors: [{ messageId: "privatePackageImport" }],
    },
  ],
});

tester.run("allowed-package-dependencies", eslintRule(allowedPackageDependencies), {
  valid: [
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings },
    { code: 'import { value } from "@example/beta";', filename: clientFile, settings },
    { code: 'import { value } from "@example/beta";', filename: alphaFile, settings: allowedBetaAliasSettings },
    { code: 'import { publicSubpath } from "@beta/public";', filename: alphaFile, settings: allowedBetaAliasSettings },
    { code: 'import "typescript";', filename: alphaFile, settings: typescriptAliasSettings },
  ],
  invalid: [{
    code: 'import { value } from "@example/beta";',
    filename: alphaFile,
    settings,
    errors: [{ messageId: "forbiddenPackageDependency" }],
  }, {
    code: 'import { publicSubpath } from "@beta/public";',
    filename: alphaFile,
    settings: typescriptAliasSettings,
    errors: [{ messageId: "forbiddenPackageDependency" }],
  }, {
    code: 'require("@example/beta");',
    filename: alphaCjsFile,
    settings,
    errors: [{ messageId: "forbiddenPackageDependency" }],
  }],
});

tester.run("BOUNDARY-002 package-layer-boundary", eslintRule(packageLayerBoundaryRules["boundary-002"]), {
  valid: [
    { code: 'import { value } from "@example/beta";', filename: alphaFile, settings },
    { code: 'import { model } from "@alpha/domain/model";', filename: alphaFile, settings: typescriptAliasSettings },
    { code: 'import { db } from "../domain/model.js";', filename: path.join(directory("alpha"), "src", "infrastructure", "service.ts"), settings },
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings: flatSettings },
  ],
  invalid: [
    {
      code: 'import { db } from "../infrastructure/db.js";',
      filename: alphaFile,
      settings,
      errors: [{ messageId: "BOUNDARY-002" }],
    },
    {
      code: 'import { db } from "@alpha/infrastructure/db";',
      filename: alphaFile,
      settings: typescriptAliasSettings,
      errors: [{ messageId: "BOUNDARY-002" }],
    },
    {
      code: 'import { db } from "#src/infrastructure/db.js";',
      filename: alphaFile,
      settings,
      errors: [{ messageId: "BOUNDARY-002" }],
    },
    {
      code: 'import { db } from "../infrastructure/db.js";',
      filename: alphaFile,
      settings: {
        monoatlas: {
          ...settings.monoatlas,
          resolverCacheKey: "package-boundaries-partial-layer-map",
          packagePolicy: {
            enabled: true,
            defaultLayout: "layered",
            packages: { "packages/alpha": { layers: { domain: "src/domain" } } },
          },
        },
      },
      errors: [{ messageId: "BOUNDARY-002" }],
    },
  ],
});

const featurePolicy = {
  enabled: true, layout: "feature-layered", enforcePublicImports: true,
  allowedDependencies: null, typeLocality: false, sourceEntrypoints: ["src/index.ts"],
  layers: {
    domain: "src/units/{feature}/domain", application: "src/units/{feature}/use",
    infrastructure: "src/units/{feature}/infra", ui: "src/units/{feature}/ui", composition: "src/units/{feature}/wire",
  },
  features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["types.ts"] } },
};
const featureSettings = {
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-feature-layered",
    declaredPackageInventory: [{ root: "packages/alpha", policy: featurePolicy }],
  },
};
const featureFile = (name: string) => path.join(directory("alpha"), "src/units/orders", name);
for (const name of ["wire/build.ts", "domain/model.ts", "use/run.ts", "infra/db.ts", "ui/render.ts"]) {
  fs.mkdirSync(path.dirname(featureFile(name)), { recursive: true });
  fs.writeFileSync(featureFile(name), "export const value = 1;\n");
}
fs.mkdirSync(path.join(directory("alpha"), "src/composition"), { recursive: true });
fs.writeFileSync(path.join(directory("alpha"), "src/composition/build.ts"), "export const build = 1;\n");

tester.run("BOUNDARY-013 package composition", eslintRule(packageLayerBoundaryRules["boundary-013"]), {
  valid: [
    { code: 'import "../composition/build.js";', filename: alphaFile, settings: flatSettings },
    { code: 'import "../use/run.js";', filename: featureFile("wire/build.ts"), settings: featureSettings },
  ],
  invalid: [
    { code: 'import "../composition/build.js";', filename: alphaFile, settings, errors: [{ messageId: "BOUNDARY-013" }] },
    ...["domain/model.ts", "use/run.ts", "infra/db.ts", "ui/render.ts"].map((file) => ({
      code: 'import "../wire/build.js";', filename: featureFile(file), settings: featureSettings,
      errors: [{ messageId: "BOUNDARY-013" }],
    })),
  ],
});

const featureEntries = ["index.ts", "types.ts"].map((name) => ({ filename: featureFile(name), settings: featureSettings }));
const privateFile = { filename: featureFile("internal.ts"), settings: featureSettings };
const forwarding = 'export { value } from "./domain/model.js";';
tester.run("package feature named re-exports", eslintRule(noInternalReexports), {
  valid: featureEntries.map((entry) => ({ ...entry, code: forwarding })),
  invalid: [{ ...privateFile, code: forwarding, errors: [{ messageId: "internalReExport" }] }],
});

for (const [messageId, rule, code] of [
  ["exportAlias", noPublicApiExportAlias, 'export { value as alias } from "./domain/model.js";'],
  ["wildcardExport", noPublicApiWildcardExport, 'export * from "./domain/model.js";'],
] as const) {
  tester.run(`package feature public API ${messageId}`, eslintRule(rule), {
    valid: [{ ...privateFile, code }, ...featureEntries.map((entry) => ({ ...entry, code: forwarding }))],
    invalid: featureEntries.map((entry) => ({ ...entry, code, errors: [{ messageId }] })),
  });
}

fs.writeFileSync(featureFile("forward.ts"), forwarding);
tester.run("package feature public API forwarding", eslintRule(noPassThroughPublicApi), {
  valid: featureEntries.map((entry) => ({ ...entry, code: forwarding })),
  invalid: featureEntries.map((entry) => ({
    ...entry, code: 'export { value } from "./forward.js";', errors: [{ messageId: "passThrough" }],
  })),
});
