/*
 * @scenario-id monoatlas-analyzer-repository-module-specifier-resolver-cache
 * @targets package:analyzer
 * @scenario keeps entrypoint observations with their originating feature context
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: keeps entrypoint observations with their originating feature context
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import { featureForFile, firstExistingFeatureEntrypoint, resolveModuleSpecifier } from "#src/features/repository/composition/operations/typescript.js";
import { getModuleSpecifierResolverCacheStats, hasExistingFeatureEntrypoint } from "#src/features/repository/infrastructure/observation/module-specifier-resolver.js";

const temporaryRoots: string[] = [];

function makeRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-resolver-"));
  temporaryRoots.push(root);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  return root;
}

function resolve(root: string, resolverContext: ReturnType<typeof createResolverContext>, specifier: string, settingsOverrides = {}) {
  return resolveModuleSpecifier({
    importerPath: path.join(root, "src", "entry.ts"),
    specifier,
    settings: {
      root,
      alias: "@",
      paths: { source: "src", features: "src/features", packages: null },
      ...settingsOverrides,
    },
    cwd: root,
    resolverContext,
  });
}

function writeSource(root: string, relativePath: string) {
  const filename = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, "export {};");
  return filename;
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("module specifier resolver caches", () => {
  it("keeps entrypoint observations with their originating feature context", () => {
    const root = makeRepository();
    const settings = { root, paths: { features: "src/features" } };
    const filename = path.join(root, "src/features/orders/domain/value.ts");
    const first = featureForFile(filename, settings, root, createResolverContext())!;
    expect(hasExistingFeatureEntrypoint(first)).toBe(false);
    expect(firstExistingFeatureEntrypoint(first)).toBeNull();

    writeSource(root, "src/features/orders/index.ts");
    const second = featureForFile(filename, settings, root, createResolverContext())!;
    expect(hasExistingFeatureEntrypoint(second)).toBe(true);
    expect(firstExistingFeatureEntrypoint(second)).toBe("index.ts");
    expect(hasExistingFeatureEntrypoint(first)).toBe(false);
    expect(firstExistingFeatureEntrypoint(first)).toBeNull();
    expect(Object.keys(second).sort()).toEqual(["name", "root"]);
  });

  it("reuses a resolution and performs no additional stat work in one run", () => {
    const root = makeRepository();
    const target = writeSource(root, "src/domain/canvasFrame.ts");
    const context = createResolverContext();

    const first = resolve(root, context, "./domain/canvasFrame.js");
    const afterFirst = getModuleSpecifierResolverCacheStats(context);
    const second = resolve(root, context, "./domain/canvasFrame.js");
    const afterSecond = getModuleSpecifierResolverCacheStats(context);

    expect(first?.target).toBe(target);
    expect(second).toEqual(first);
    expect(afterFirst.resolveMisses).toBe(1);
    expect(afterFirst.statMisses).toBeGreaterThan(0);
    expect(afterSecond.resolveHits).toBe(1);
    expect(afterSecond.statMisses).toBe(afterFirst.statMisses);
  });

  it("caches a negative result only within its resolver context", () => {
    const root = makeRepository();
    const context = createResolverContext();
    const specifier = "./domain/newFile.js";

    const first = resolve(root, context, specifier);
    const afterFirst = getModuleSpecifierResolverCacheStats(context);
    writeSource(root, "src/domain/newFile.ts");
    const inOldRun = resolve(root, context, specifier);
    const inNewRun = resolve(root, createResolverContext(), specifier);

    expect(first?.target).toBeNull();
    expect(inOldRun).toEqual(first);
    expect(inNewRun?.target).toBe(path.join(root, "src/domain/newFile.ts"));
    expect(getModuleSpecifierResolverCacheStats(context).resolveHits).toBe(1);
    expect(afterFirst.statMisses).toBeGreaterThan(0);
  });

  it("observes added and deleted files in fresh contexts", () => {
    const root = makeRepository();
    const context = createResolverContext();
    const specifier = "./domain/item.js";

    expect(resolve(root, context, specifier)?.target).toBeNull();
    const target = writeSource(root, "src/domain/item.ts");
    expect(resolve(root, createResolverContext(), specifier)?.target).toBe(target);

    fs.unlinkSync(target);
    expect(resolve(root, createResolverContext(), specifier)?.target).toBeNull();
  });

  it("retargets from ts to tsx when a fresh run sees filesystem changes", () => {
    const root = makeRepository();
    const staleContext = createResolverContext();
    const specifier = "./domain/view.js";
    const ts = writeSource(root, "src/domain/view.ts");

    expect(resolve(root, staleContext, specifier)?.target).toBe(ts);
    fs.unlinkSync(ts);
    const tsx = writeSource(root, "src/domain/view.tsx");

    expect(resolve(root, staleContext, specifier)?.target).toBe(ts);
    expect(resolve(root, createResolverContext(), specifier)?.target).toBe(tsx);
  });

  it("isolates two repositories and interleaved runs", () => {
    const firstRoot = makeRepository();
    const secondRoot = makeRepository();
    const firstContext = createResolverContext();
    const secondContext = createResolverContext();
    const firstTarget = writeSource(firstRoot, "src/domain/value.ts");
    const secondTarget = writeSource(secondRoot, "src/domain/value.tsx");

    expect(resolve(firstRoot, firstContext, "./domain/value.js")?.target).toBe(firstTarget);
    expect(resolve(secondRoot, secondContext, "./domain/value.js")?.target).toBe(secondTarget);

    fs.unlinkSync(firstTarget);
    const replacement = writeSource(firstRoot, "src/domain/value.tsx");
    expect(resolve(firstRoot, firstContext, "./domain/value.js")?.target).toBe(firstTarget);
    expect(resolve(firstRoot, createResolverContext(), "./domain/value.js")?.target).toBe(replacement);
    expect(resolve(secondRoot, secondContext, "./domain/value.js")?.target).toBe(secondTarget);
  });

  it("makes no-context calls see filesystem changes", () => {
    const root = makeRepository();
    const specifier = "./domain/later.js";

    expect(resolveModuleSpecifier({
      importerPath: path.join(root, "src", "entry.ts"),
      specifier,
      settings: { root, paths: { source: "src" } },
      cwd: root,
    })?.target).toBeNull();
    const target = writeSource(root, "src/domain/later.ts");
    expect(resolveModuleSpecifier({
      importerPath: path.join(root, "src", "entry.ts"),
      specifier,
      settings: { root, paths: { source: "src" } },
      cwd: root,
    })?.target).toBe(target);
  });

  it("resolves package imports from the nearest manifest using cwd and mapped extensions", () => {
    const root = makeRepository();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      imports: { "#src/*": "./src/parent/*" },
    }));
    fs.mkdirSync(path.join(root, "src", "nested"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "nested", "entry.ts"), "");
    fs.mkdirSync(path.join(root, "src", "nested", "runtime"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "nested", "package.json"), JSON.stringify({
      imports: { "#src/*": { types: "./types/*", browser: "./browser/*", import: "./runtime/*.ts" } },
    }));
    const target = writeSource(root, "src/nested/runtime/model.ts");

    expect(resolveModuleSpecifier({
      importerPath: "src/nested/entry.ts",
      specifier: "#src/model",
      settings: { root, paths: { source: "src" } },
      cwd: root,
      resolverContext: createResolverContext(),
    })?.target).toBe(target);
  });

  it("uses declarations as a type-only fallback for package imports", () => {
    const root = makeRepository();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      imports: { "#src/*": "./src/*" },
    }));
    fs.mkdirSync(path.join(root, "src", "domain"), { recursive: true });
    fs.writeFileSync(path.join(root, "src", "domain", "entry.ts"), "");
    const declaration = path.join(root, "src", "domain", "model.d.ts");
    fs.writeFileSync(declaration, "export interface Model {}");
    const settings = { root, paths: { source: "src" } };
    const importerPath = "src/domain/entry.ts";

    expect(resolveModuleSpecifier({
      importerPath, specifier: "#src/domain/model.js", settings, cwd: root,
      resolverContext: createResolverContext(),
    })?.target).toBeNull();
    expect(resolveModuleSpecifier({
      importerPath, specifier: "#src/domain/model.js", settings, cwd: root, kind: "type",
      resolverContext: createResolverContext(),
    })?.target).toBe(declaration);
  });

  it("prefers TypeScript type-resolution candidates over a coexisting runtime file", () => {
    const root = makeRepository();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      imports: { "#src/*": "./src/*" },
    }));
    fs.mkdirSync(path.join(root, "src", "domain"), { recursive: true });
    const importerPath = "src/domain/entry.ts";
    fs.writeFileSync(path.join(root, importerPath), "");
    const runtime = path.join(root, "src", "domain", "model.js");
    const declaration = path.join(root, "src", "domain", "model.d.ts");
    fs.writeFileSync(runtime, "export const value = 1;");
    fs.writeFileSync(declaration, "export interface Model {}");

    expect(resolveModuleSpecifier({
      importerPath, specifier: "#src/domain/model.js", settings: { root, paths: { source: "src" } }, cwd: root,
      resolverContext: createResolverContext(),
    })?.target).toBe(runtime);
    expect(resolveModuleSpecifier({
      importerPath, specifier: "#src/domain/model.js", settings: { root, paths: { source: "src" } }, cwd: root, kind: "type",
      resolverContext: createResolverContext(),
    })?.target).toBe(declaration);
  });

  it("uses the most specific package import pattern and honors a null exact match", () => {
    const root = makeRepository();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      imports: {
        "#src/*": "./src/general/*",
        "#src/private/*": "./src/private/*",
        "#src/private/blocked.js": null,
      },
    }));
    const specific = writeSource(root, "src/private/item.ts");
    writeSource(root, "src/general/private/item.ts");
    writeSource(root, "src/private/blocked.ts");
    const importerPath = path.join(root, "src", "entry.ts");
    const settings = { root, paths: { source: "src" } };

    expect(resolveModuleSpecifier({ importerPath, specifier: "#src/private/item.js", settings, cwd: root })?.target)
      .toBe(specific);
    expect(resolveModuleSpecifier({ importerPath, specifier: "#src/private/blocked.js", settings, cwd: root }))
      .toBeNull();
  });

  it("observes package imports manifest changes in a fresh resolver context", () => {
    const root = makeRepository();
    const manifest = path.join(root, "package.json");
    const importerPath = path.join(root, "src", "entry.ts");
    const firstTarget = writeSource(root, "src/first/model.ts");
    const secondTarget = writeSource(root, "src/second/model.ts");
    const writeManifest = (directory: string) => fs.writeFileSync(manifest, JSON.stringify({
      imports: { "#src/*": `./src/${directory}/*` },
    }));
    writeManifest("first");
    const settings = { root, paths: { source: "src" } };
    const staleContext = createResolverContext();

    expect(resolveModuleSpecifier({ importerPath, specifier: "#src/model.js", settings, cwd: root, resolverContext: staleContext })?.target)
      .toBe(firstTarget);
    writeManifest("second");
    expect(resolveModuleSpecifier({ importerPath, specifier: "#src/model.js", settings, cwd: root, resolverContext: staleContext })?.target)
      .toBe(firstTarget);
    expect(resolveModuleSpecifier({ importerPath, specifier: "#src/model.js", settings, cwd: root, resolverContext: createResolverContext() })?.target)
      .toBe(secondTarget);
  });

  it("does not inherit package imports through a nearer manifest without imports", () => {
    const root = makeRepository();
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      imports: { "#src/*": "./src/*" },
    }));
    const nested = path.join(root, "src", "nested");
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, "package.json"), JSON.stringify({ name: "nested" }));
    fs.writeFileSync(path.join(nested, "entry.ts"), "");
    writeSource(root, "src/nested/model.ts");

    expect(resolveModuleSpecifier({
      importerPath: path.join(nested, "entry.ts"),
      specifier: "#src/model.js",
      settings: { root, paths: { source: "src" } },
      cwd: root,
    })).toBeNull();
  });
});
