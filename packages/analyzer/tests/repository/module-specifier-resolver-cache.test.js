import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { createResolverContext } from "@/repository/resolver-context.js";
import {
  featureForFile,
  firstExistingFeatureEntrypoint,
  getModuleSpecifierResolverCacheStats,
  hasExistingFeatureEntrypoint,
  resolveModuleSpecifier,
} from "@/repository/module-specifier-resolver.js";

const temporaryRoots = [];

function makeRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-resolver-"));
  temporaryRoots.push(root);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  return root;
}

function resolve(root, resolverContext, specifier, settingsOverrides = {}) {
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

function writeSource(root, relativePath) {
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
    const first = featureForFile(filename, settings, root, createResolverContext());
    expect(hasExistingFeatureEntrypoint(first)).toBe(false);
    expect(firstExistingFeatureEntrypoint(first)).toBeNull();

    writeSource(root, "src/features/orders/index.ts");
    const second = featureForFile(filename, settings, root, createResolverContext());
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
});
