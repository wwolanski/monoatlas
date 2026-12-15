/*
 * @scenario-id monoatlas-analyzer-eslint-rules-architecture-package-boundaries
 * @targets package:analyzer
 * @scenario discovers deeply nested package manifests deterministically and excludes symlinked directories
 * @flow Lint positive and negative source fixtures with the configured rule → inspect diagnostics, controls, and exceptions.
 * @expect The analyzer reports the verified result: discovers deeply nested package manifests deterministically and excludes symlinked directories
 */

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import tseslint from "typescript-eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import noInternalReexports from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import noPassThroughPublicApi from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noPublicApiExportAlias from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/features/analysis/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { packageForFile, packageForSpecifier } from "#src/features/repository/composition/operations/observations.js";
import { scanPackageInventory } from "#src/features/repository/composition/operations/observations.js";
import { resolveEslintModule } from "#src/features/repository/composition/operations/typescript.js";
import { moduleRootForPublicApi } from "#src/features/repository/typescript.js";

import { eslintRule } from "../eslint-compat.js";

RuleTester.describe = describe;
RuleTester.it = it;

const root = path.join(os.tmpdir(), `monoatlas-package-boundaries-${process.pid}-${randomUUID()}`);
const directory = (name: string) => path.join(root, "packages", name);
function setupPackageSkeleton() {
  fs.mkdirSync(root, { recursive: true });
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
}
const tsconfigPath = path.join(root, "tsconfig.json");
function setupPackageTsconfig() {
  fs.writeFileSync(tsconfigPath, JSON.stringify({
  compilerOptions: {
    baseUrl: ".",
    paths: {
      "@alpha/*": ["packages/alpha/src/*"],
      "@beta/*": ["packages/beta/src/*"],
    },
  },
  }));
}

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
const ruleTester = new RuleTester({ languageOptions: { parser: tseslint.parser } });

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

ruleTester.run("no-private-package-imports", eslintRule(noPrivatePackageImports), {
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

ruleTester.run("allowed-package-dependencies", eslintRule(allowedPackageDependencies), {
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

ruleTester.run("BOUNDARY-002 package-layer-boundary", eslintRule(packageLayerBoundaryRules["boundary-002"]), {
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
  enabled: true, layout: "feature-layered" as const, enforcePublicImports: true,
  allowedDependencies: null, sourceEntrypoints: ["src/index.ts"],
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
const packageScopedFeatureSettings = {
  monoatlas: {
    ...featureSettings.monoatlas,
    resolverCacheKey: "package-boundaries-feature-scoped-inventory",
    packageRoot: "packages/alpha",
    paths: { ...settings.monoatlas.paths, packages: "packages/alpha" },
    packagePolicy: {
      enabled: true,
      defaultLayout: "auto",
      packages: { "packages/alpha": {
        ...featurePolicy,
        features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["extra.ts"] } },
      } },
    },
    declaredPackageInventory: [{ root: "packages/alpha", policy: {
      ...featurePolicy,
      features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, publicEntries: ["extra.ts"] } },
    } }],
  },
};
function setupPackageFacadeFiles() {
  fs.writeFileSync(path.join(directory("alpha"), "src/index.ts"), 'export * from "./units/orders/index.js";\n');
  fs.writeFileSync(path.join(directory("alpha"), "src/public.ts"), 'export { value as publicValue } from "./units/orders/index.js";\n');
}
const facadeSettings = {
  monoatlas: {
    ...featureSettings.monoatlas,
    resolverCacheKey: "package-boundaries-feature-facade",
    declaredPackageInventory: [{ root: "packages/alpha", policy: {
      ...featurePolicy,
      sourceEntrypoints: ["src/index.ts", "src/public.ts"],
      facade: { explicitExports: true, stableNames: true, directEntries: false },
    } }],
  },
};
const featureFile = (name: string) => path.join(directory("alpha"), "src/units/orders", name);
it("classifies a package-scoped additional feature entry as a module entry", () => {
  const owner = packageForFile(featureFile("extra.ts"), packageScopedFeatureSettings.monoatlas, root);
  expect(owner?.policy.features?.orders?.publicEntries).toEqual(["extra.ts"]);
  expect(path.relative(owner!.root, featureFile("extra.ts")).split(path.sep).join("/")).toBe("src/units/orders/extra.ts");
  expect(owner?.policy)
    .toMatchObject({ layout: "feature-layered", enabled: true, features: { orders: { publicEntries: ["extra.ts"] } } });
  expect(moduleRootForPublicApi(featureFile("extra.ts"), packageScopedFeatureSettings.monoatlas))
    .toBe(path.join(directory("alpha"), "src/units/orders"));
});
function setupPackageFeatureFiles() {
  for (const name of ["wire/build.ts", "domain/model.ts", "use/run.ts", "infra/db.ts", "ui/render.ts"]) {
    fs.mkdirSync(path.dirname(featureFile(name)), { recursive: true });
    fs.writeFileSync(featureFile(name), "export const value = 1;\n");
  }
  fs.mkdirSync(path.join(directory("alpha"), "src/composition"), { recursive: true });
  fs.writeFileSync(path.join(directory("alpha"), "src/composition/build.ts"), "export const build = 1;\n");
}

ruleTester.run("BOUNDARY-013 package composition", eslintRule(packageLayerBoundaryRules["boundary-013"]), {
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
ruleTester.run("package feature named re-exports", eslintRule(noInternalReexports), {
  valid: featureEntries.map((entry) => ({ ...entry, code: forwarding })),
  invalid: [{ ...privateFile, code: forwarding, errors: [{ messageId: "internalReExport" }] }],
});

for (const [messageId, rule, code] of [
  ["exportAlias", noPublicApiExportAlias, 'export { value as alias } from "./domain/model.js";'],
  ["wildcardExport", noPublicApiWildcardExport, 'export * from "./domain/model.js";'],
] as const) {
  ruleTester.run(`package feature public API ${messageId}`, eslintRule(rule), {
    valid: [{ ...privateFile, code }, ...featureEntries.map((entry) => ({ ...entry, code: forwarding }))],
    invalid: featureEntries.map((entry) => ({ ...entry, code, errors: [{ messageId }] })),
  });
}

function setupPackageForwardingFile() {
  fs.writeFileSync(featureFile("forward.ts"), forwarding);
}
ruleTester.run("package feature public API forwarding", eslintRule(noPassThroughPublicApi), {
  valid: featureEntries.map((entry) => ({ ...entry, code: forwarding })),
  invalid: featureEntries.map((entry) => ({
    ...entry, code: 'export { value } from "./forward.js";', errors: [{ messageId: "passThrough" }],
  })),
});
ruleTester.run("package-scoped feature entries include additional declared public entries", eslintRule(noPublicApiWildcardExport), {
  valid: [],
  invalid: [{ filename: featureFile("extra.ts"), code: 'export * from "./domain/model.js";', settings: packageScopedFeatureSettings, errors: [{ messageId: "wildcardExport" }] }],
});

ruleTester.run("declared package distribution facade exports", eslintRule(noPublicApiWildcardExport), {
  valid: [{ filename: path.join(directory("alpha"), "src/index.ts"), code: 'export { value } from "./units/orders/index.js";', settings: featureSettings }],
  invalid: [{ filename: path.join(directory("alpha"), "src/index.ts"), code: 'export * from "./units/orders/index.js";', settings: facadeSettings, errors: [{ messageId: "wildcardExport" }] }],
});

ruleTester.run("declared package distribution facade names", eslintRule(noPublicApiExportAlias), {
  valid: [{ filename: path.join(directory("alpha"), "src/public.ts"), code: 'export { value } from "./units/orders/index.js";', settings: facadeSettings }],
  invalid: [{ filename: path.join(directory("alpha"), "src/public.ts"), code: 'export { value as publicValue } from "./units/orders/index.js";', settings: facadeSettings, errors: [{ messageId: "exportAlias" }] }],
});

const layeredSettings = {
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-layered-entry",
    packagePolicy: {
      enabled: true,
      defaultLayout: "flat",
      packages: { "packages/alpha": { enabled: true, layout: "layered", sourceEntrypoints: ["src/index.ts"] } },
    },
  },
};
function setupLayeredPackageFiles() {
  fs.writeFileSync(path.join(directory("alpha"), "src/application.ts"), 'export { value } from "./domain/model.js";\n');
  fs.writeFileSync(path.join(directory("alpha"), "src/domain", "model.ts"), "export const value = 1;\n");
}
ruleTester.run("layered package declared module entries", eslintRule(noPassThroughPublicApi), {
  valid: [{ filename: path.join(directory("alpha"), "src/index.ts"), code: 'export { value } from "./application.js";', settings: flatSettings }],
  invalid: [{ filename: path.join(directory("alpha"), "src/index.ts"), code: 'export { value } from "./application.js";', settings: layeredSettings, errors: [{ messageId: "passThrough" }] }],
});

const sdkSettings = { monoatlas: { ...layeredSettings.monoatlas, resolverCacheKey: "layered-sdk",
  packagePolicy: { ...layeredSettings.monoatlas.packagePolicy, packages: { "packages/alpha": {
    ...layeredSettings.monoatlas.packagePolicy.packages["packages/alpha"],
    facade: { stableNames: false, explicitExports: true, directEntries: true },
  } } },
} };
const sdkAlias = { filename: path.join(directory("alpha"), "src/index.ts"), code: 'export type { Value as PublicValue } from "./model.js";' };
ruleTester.run("layered SDK facade permits its chosen external names", eslintRule(noPublicApiExportAlias), {
  valid: [{ ...sdkAlias, settings: sdkSettings }],
  invalid: [{ ...sdkAlias, settings: layeredSettings, errors: [{ messageId: "exportAlias" }] }],
});
ruleTester.run("layered SDK facade still requires explicit exports", eslintRule(noPublicApiWildcardExport), {
  valid: [{ ...sdkAlias, settings: sdkSettings }],
  invalid: [{ filename: sdkAlias.filename, code: 'export * from "./model.js";', settings: sdkSettings, errors: [{ messageId: "wildcardExport" }] }],
});

const unresolvedAutoRoot = directory("gamma");
function setupAutoPackageFiles() {
fs.mkdirSync(path.join(unresolvedAutoRoot, "src/domain"), { recursive: true });
fs.writeFileSync(path.join(unresolvedAutoRoot, "package.json"), JSON.stringify({
  name: "@example/gamma", exports: { ".": "./src/index.ts" },
}));
fs.writeFileSync(path.join(unresolvedAutoRoot, "src/index.ts"), 'export { value } from "./application.js";\n');
fs.writeFileSync(path.join(unresolvedAutoRoot, "src/application.ts"), 'export { value } from "./domain/model.js";\n');
fs.writeFileSync(path.join(unresolvedAutoRoot, "src/domain/model.ts"), "export const value = 1;\n");
}
const autoSettings = {
  monoatlas: {
    ...settings.monoatlas,
    resolverCacheKey: "package-boundaries-auto-layering",
    packagePolicy: {
      enabled: true,
      defaultLayout: "auto",
      packages: { "packages/alpha": { enabled: true, sourceEntrypoints: ["src/index.ts"] },
        "packages/gamma": { enabled: true, sourceEntrypoints: ["src/index.ts"] } },
    },
  },
};
ruleTester.run("auto package module entry selection", eslintRule(noPassThroughPublicApi), {
  valid: [{ filename: path.join(unresolvedAutoRoot, "src/index.ts"), code: 'export { value } from "./application.js";', settings: autoSettings }],
  invalid: [{ filename: path.join(directory("alpha"), "src/index.ts"), code: 'export { value } from "./application.js";', settings: autoSettings, errors: [{ messageId: "passThrough" }] }],
});

const contractEntrySettings = {
  monoatlas: {
    ...featureSettings.monoatlas,
    resolverCacheKey: "package-boundaries-contract-entry",
    packageContract: { entries: { internal: { source: "src/contract-entry.ts" } } },
  },
};
const contractEntryFile = path.join(directory("alpha"), "src/contract-entry.ts");
function setupContractEntryFile() {
  fs.writeFileSync(contractEntryFile, "export const contract = 1;\n");
}
ruleTester.run("package contract entry declarations", eslintRule(noInternalReexports), {
  valid: [{ filename: contractEntryFile, code: 'export { value } from "./units/orders/domain/model.js";', settings: contractEntrySettings }],
  invalid: [{ filename: path.join(directory("alpha"), "src/secret.ts"), code: 'export { value } from "./units/orders/domain/model.js";', settings: contractEntrySettings, errors: [{ messageId: "internalReExport" }] }],
});

beforeAll(() => {
  setupPackageSkeleton();
  setupPackageTsconfig();
  setupPackageFacadeFiles();
  setupPackageFeatureFiles();
  setupPackageForwardingFile();
  setupLayeredPackageFiles();
  setupAutoPackageFiles();
  setupContractEntryFile();
});
