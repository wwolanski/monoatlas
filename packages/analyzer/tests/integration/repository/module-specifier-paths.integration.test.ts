/*
 * @scenario-id monoatlas-analyzer-repository-module-specifier-paths
 * @targets package:analyzer
 * @scenario uses inherited JSONC paths rooted at the declaring config without baseUrl
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: uses inherited JSONC paths rooted at the declaring config without baseUrl
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveModuleSpecifier } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

const temporaryRoots: string[] = [];

type ResolverSettings = NonNullable<NonNullable<Parameters<typeof resolveModuleSpecifier>[0]>["settings"]>;
type ResolverContext = ReturnType<typeof createResolverContext>;

function makeRepository(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ts-paths-"));
  temporaryRoots.push(root);
  return root;
}

function write(root: string, relativePath: string, contents = "export {};") {
  const filename = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function tsconfig(root: string, relativePath: string, compilerOptions: Record<string, unknown>, extendsPath?: string) {
  const value = {
    ...(extendsPath ? { extends: extendsPath } : {}),
    compilerOptions,
  };
  return write(root, relativePath, `${JSON.stringify(value, null, 2)}\n`);
}

function resolve(root: string, importerPath: string, specifier: string,
  resolverContext: ResolverContext = createResolverContext(), settings: ResolverSettings = {}) {
  return resolveModuleSpecifier({
    importerPath,
    specifier,
    settings: { root, alias: "@", paths: { source: "src" }, ...settings },
    cwd: root,
    resolverContext,
  });
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("TypeScript path aliases in module resolution", () => {
  it("observes only the self-hosted package sources and local test helpers across the dist switch", () => {
    const root = makeRepository();
    const manifest = { name: "@monoatlas/analyzer", imports: { "#src/*": "./dist/*" } };
    write(root, "packages/analyzer/package.json", JSON.stringify(manifest));
    const adapter = write(root, "packages/analyzer/src/infrastructure/adapter.js");
    const test = write(root, "packages/analyzer/tests/adapter.unit.test.js");
    const source = write(root, "packages/analyzer/src/application/port.ts");
    const artifact = write(root, "packages/analyzer/dist/application/port.js");
    const helper = write(root, "packages/analyzer/tests/support/verify.mts");

    expect(resolve(root, adapter, "#src/application/port.js")?.target).toBe(source);
    expect(resolve(root, test, "#tests/support/verify.mjs")?.target).toBe(helper);
    expect(resolve(root, adapter, "#tests/support/verify.mjs")).toBeNull();
    expect(resolve(root, test, "#tests/../src/application/port.js")).toBeNull();
    fs.rmSync(source);
    expect(resolve(root, adapter, "#src/application/port.js")?.target).toBeNull();

    write(root, "packages/analyzer/package.json", JSON.stringify({ ...manifest, name: "@shop/analyzer" }));
    expect(resolve(root, adapter, "#src/application/port.js")?.target).toBe(artifact);
    expect(resolve(root, test, "#tests/support/verify.mjs")).toBeNull();
  });

  it("uses inherited JSONC paths rooted at the declaring config without baseUrl", () => {
    const root = makeRepository();
    write(root, "apps/base/tsconfig.shared.json", `{
      // The path target is relative to this declaring config.
      "compilerOptions": { "paths": { "@shared/*": ["./src/shared/*"] } }
    }`);
    write(root, "apps/client/tsconfig.json", JSON.stringify({ extends: "../base/tsconfig.shared.json" }));
    const importer = write(root, "apps/client/src/main.ts");
    const target = write(root, "apps/base/src/shared/model.ts");

    const result = resolve(root, importer, "@shared/model.js");

    expect(result).toMatchObject({ kind: "alias", target });
  });

  it("prefers exact and more-specific suffix wildcard keys", () => {
    const root = makeRepository();
    tsconfig(root, "apps/client/tsconfig.json", {
      baseUrl: ".",
      paths: {
        "@scope/*": ["src/general/*"],
        "@scope/*/view": ["src/suffix/*/view"],
        "@scope/domain/view": ["src/exact-view.ts"],
      },
    });
    const importer = write(root, "apps/client/src/main.ts");
    const exact = write(root, "apps/client/src/exact-view.ts");
    const suffix = write(root, "apps/client/src/suffix/domain/view.ts");
    const suffixFeature = write(root, "apps/client/src/suffix/feature/view.ts");
    write(root, "apps/client/src/general/domain/view.ts");

    expect(resolve(root, importer, "@scope/domain/view")?.target).toBe(exact);
    expect(resolve(root, importer, "@scope/feature/view")?.target).toBe(suffixFeature);
    expect(suffix).not.toBe(exact);
  });

  it("resolves identical aliases independently in nested application projects", () => {
    const root = makeRepository();
    tsconfig(root, "apps/admin/tsconfig.json", { baseUrl: ".", paths: { "@/*": ["src/*"] } });
    tsconfig(root, "apps/store/tsconfig.json", { baseUrl: ".", paths: { "@/*": ["src/*"] } });
    const adminImporter = write(root, "apps/admin/src/main.ts");
    const storeImporter = write(root, "apps/store/src/main.ts");
    const adminTarget = write(root, "apps/admin/src/domain/model.ts");
    const storeTarget = write(root, "apps/store/src/domain/model.ts");
    const context = createResolverContext();

    expect(resolve(root, adminImporter, "@/domain/model.js", context)?.target).toBe(adminTarget);
    expect(resolve(root, storeImporter, "@/domain/model.js", context)?.target).toBe(storeTarget);
  });

  it("uses only the same-directory project that owns the importer", () => {
    const root = makeRepository();
    const sourceConfig = tsconfig(root, "apps/admin/tsconfig.json", {
      baseUrl: ".",
      paths: { "@admin/*": ["src/*"] },
    });
    const buildConfig = tsconfig(root, "apps/admin/tsconfig.build.json", {
      baseUrl: ".",
      paths: { "@admin/*": ["build-src/*"] },
    });
    const importer = write(root, "apps/admin/src/main.ts");
    const sourceTarget = write(root, "apps/admin/src/domain/model.ts");
    write(root, "apps/admin/build-src/domain/model.ts");
    const moduleResolutionProjects = [
      { path: sourceConfig, fileNames: [importer] },
      { path: buildConfig, fileNames: [path.join(root, "apps/admin/build-src/main.ts")] },
    ];

    const result = resolve(root, importer, "@admin/domain/model.js", createResolverContext(), {
      moduleResolutionProjects,
    });

    expect(result).toMatchObject({ aliasSource: "typescript-paths", target: sourceTarget });
  });

  it("isolates resolution caches for descriptor arrays with different file memberships", () => {
    const root = makeRepository();
    const project = tsconfig(root, "apps/admin/tsconfig.paths.json", {
      baseUrl: ".",
      paths: { "@admin/*": ["src/*"] },
    });
    const importer = write(root, "apps/admin/src/main.ts");
    const target = write(root, "apps/admin/src/domain/model.ts");
    const resolverContext = createResolverContext();
    const owningProjects = [{ path: project, fileNames: [importer] }];
    const nonOwningProjects = [{ path: project, fileNames: [path.join(root, "apps/admin/src/other.ts")] }];

    expect(resolve(root, importer, "@admin/domain/model.js", resolverContext, {
      moduleResolutionProjects: owningProjects,
    })?.target).toBe(target);
    expect(resolve(root, importer, "@admin/domain/model.js", resolverContext, {
      moduleResolutionProjects: nonOwningProjects,
    })).toBeNull();
  });

  it("uses a selected nonstandard project config for importers outside project fileNames", () => {
    const root = makeRepository();
    const project = tsconfig(root, "apps/client/tsconfig.paths.json", {
      baseUrl: ".",
      paths: { "@client/*": ["src/*"] },
    });
    const importer = write(root, "apps/client/src/theme.css", "@import \"@client/styles/tokens.css?inline\";");
    const target = write(root, "apps/client/src/styles/tokens.css");

    const result = resolve(root, importer, "@client/styles/tokens.css?inline", createResolverContext(), {
      moduleResolutionProjects: [project],
    });

    expect(result).toMatchObject({ kind: "alias", target });
  });

  it("keeps relative imports working and leaves unknown packages external", () => {
    const root = makeRepository();
    tsconfig(root, "apps/client/tsconfig.json", { baseUrl: ".", paths: { "@/*": ["src/*"] } });
    const importer = write(root, "apps/client/src/main.ts");
    const relativeTarget = write(root, "apps/client/src/domain/model.ts");

    expect(resolve(root, importer, "./domain/model.js")?.target).toBe(relativeTarget);
    expect(resolve(root, importer, "some-unmapped-package/subpath")).toBeNull();
  });

  it("does not require an absent lint project to inspect an untyped file", () => {
    const root = makeRepository();
    const importer = write(root, "src/main.js");
    const target = write(root, "src/model.ts");
    const settings = { moduleResolutionProjects: [path.join(root, "tsconfig.missing.json")] };

    expect(resolve(root, importer, "vitest", createResolverContext(), settings)).toBeNull();
    expect(resolve(root, importer, "@/model.js", createResolverContext(), settings)?.target).toBe(target);
  });

  it("retains a missing mapped target as a local alias with no resolved file", () => {
    const root = makeRepository();
    tsconfig(root, "apps/client/tsconfig.json", { baseUrl: ".", paths: { "@/*": ["src/*"] } });
    const importer = write(root, "apps/client/src/main.ts");

    expect(resolve(root, importer, "@/domain/missing.js")).toMatchObject({
      kind: "alias",
      unresolved: path.join(root, "apps/client/src/domain/missing.js"),
      target: null,
    });
  });

  it("returns no unique target when multiple mapped files exist", () => {
    const root = makeRepository();
    tsconfig(root, "apps/client/tsconfig.json", {
      baseUrl: ".",
      paths: { "@shared/*": ["src/first/*", "src/second/*"] },
    });
    const importer = write(root, "apps/client/src/main.ts");
    write(root, "apps/client/src/first/model.ts");
    write(root, "apps/client/src/second/model.ts");

    expect(resolve(root, importer, "@shared/model.js")).toMatchObject({
      kind: "alias",
      target: null,
    });
  });

  it("observes tsconfig mapping edits only in a fresh resolver context", () => {
    const root = makeRepository();
    const configPath = tsconfig(root, "apps/client/tsconfig.json", {
      baseUrl: ".",
      paths: { "@/*": ["src/first/*"] },
    });
    const importer = write(root, "apps/client/src/main.ts");
    const firstTarget = write(root, "apps/client/src/first/model.ts");
    const secondTarget = write(root, "apps/client/src/second/model.ts");
    const settings = { root };
    const staleContext = createResolverContext();

    expect(resolve(root, importer, "@/model.js", staleContext, settings)?.target).toBe(firstTarget);
    tsconfig(root, "apps/client/tsconfig.json", {
      baseUrl: ".",
      paths: { "@/*": ["src/second/*"] },
    });

    expect(resolve(root, importer, "@/model.js", staleContext, settings)?.target).toBe(firstTarget);
    expect(resolve(root, importer, "@/model.js", createResolverContext(), settings)?.target).toBe(secondTarget);
    expect(fs.existsSync(configPath)).toBe(true);
  });
});
