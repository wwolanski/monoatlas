import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";
import { afterAll, describe, expect, it } from "vitest";

import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaries,
} from "@/eslint-rules/architecture/package-boundaries.js";
import { packageForSpecifier } from "@/repository/package-context.js";
import { scanPackageInventory } from "@/repository/package-inventory.js";

RuleTester.describe = describe;
RuleTester.it = it;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-package-boundaries-"));
const directory = (name) => path.join(root, "packages", name);
for (const [name, dependencies] of [["alpha", {}], ["beta", {}]]) {
  fs.mkdirSync(path.join(directory(name), "src", "domain"), { recursive: true });
  fs.mkdirSync(path.join(directory(name), "src", "infrastructure"), { recursive: true });
  fs.writeFileSync(path.join(directory(name), "package.json"), JSON.stringify({
    name: `@example/${name}`,
    exports: { ".": "./src/index.ts", "./public": "./src/public.ts" },
    dependencies,
  }));
}
fs.writeFileSync(path.join(directory("beta"), "src", "internal.ts"), "export const secret = 1;\n");
fs.writeFileSync(path.join(directory("alpha"), "src", "infrastructure", "db.ts"), "export const db = 1;\n");
fs.mkdirSync(path.join(root, "client", "src"), { recursive: true });

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

const settings = {
  repoatlas: {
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
const flatSettings = {
  repoatlas: {
    ...settings.repoatlas,
    resolverCacheKey: "package-boundaries-flat",
    packagePolicy: { enabled: true, defaultLayout: "flat", packages: {} },
  },
};
const disabledBetaSettings = {
  repoatlas: {
    ...settings.repoatlas,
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
    ...settings.repoatlas,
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
    ...settings.repoatlas,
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
const alphaCjsFile = path.join(directory("alpha"), "src", "domain", "service.cjs");
const clientFile = path.join(root, "client", "src", "consumer.ts");
const privateCrossPackageImport = 'import { secret } from "../../../beta/' + 'src/internal.js";';

tester.run("no-private-package-imports", noPrivatePackageImports, {
  valid: [
    { code: 'import { value } from "@example/beta/public";', filename: clientFile, settings },
    { code: 'import { value } from "@example/beta";', filename: clientFile, settings },
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings },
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
      code: 'const secret = require("@example/beta/internal");',
      filename: alphaCjsFile,
      settings,
      errors: [{ messageId: "privatePackageImport" }],
    },
  ],
});

tester.run("allowed-package-dependencies", allowedPackageDependencies, {
  valid: [
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings },
    { code: 'import { value } from "@example/beta";', filename: clientFile, settings },
  ],
  invalid: [{
    code: 'import { value } from "@example/beta";',
    filename: alphaFile,
    settings,
    errors: [{ messageId: "forbiddenPackageDependency" }],
  }],
});

tester.run("package-layer-boundaries", packageLayerBoundaries, {
  valid: [
    { code: 'import { value } from "@example/beta";', filename: alphaFile, settings },
    { code: 'import { db } from "../domain/model.js";', filename: path.join(directory("alpha"), "src", "infrastructure", "service.ts"), settings },
    { code: 'import { db } from "../infrastructure/db.js";', filename: alphaFile, settings: flatSettings },
  ],
  invalid: [
    {
      code: 'import { db } from "../infrastructure/db.js";',
      filename: alphaFile,
      settings,
      errors: [{ messageId: "packageLayerDependency" }],
    },
    {
      code: 'import { db } from "../infrastructure/db.js";',
      filename: alphaFile,
      settings: {
        repoatlas: {
          ...settings.repoatlas,
          resolverCacheKey: "package-boundaries-partial-layer-map",
          packagePolicy: {
            enabled: true,
            defaultLayout: "layered",
            packages: { "packages/alpha": { layers: { domain: "src/domain" } } },
          },
        },
      },
      errors: [{ messageId: "packageLayerDependency" }],
    },
  ],
});
