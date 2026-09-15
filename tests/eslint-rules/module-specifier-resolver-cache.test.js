import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import {
  getModuleSpecifierResolverCacheStats,
  resetModuleSpecifierResolverCaches,
  resolveModuleSpecifier,
} from "@/eslint-rules/module-specifier-resolver.js";
import { fixturePath } from "@tests/support/fixture-path.js";

const projectRoot = fixturePath("shared", "eslint-project");
const importerPath = path.join(
  projectRoot,
  "src",
  "features",
  "canvas",
  "components",
  "Toolbar.tsx",
);

function settings(resolverCacheKey) {
  return {
    root: projectRoot,
    alias: "@",
    resolverCacheKey,
    paths: {
      source: "src",
      features: "src/features",
      packages: null,
      tests: null,
    },
  };
}

function resolveCanvasFrame(resolverCacheKey, specifier = "../domain/canvasFrame.js") {
  return resolveModuleSpecifier({
    importerPath,
    specifier,
    settings: settings(resolverCacheKey),
    cwd: projectRoot,
  });
}

describe("module specifier resolver caches", () => {
  beforeEach(() => {
    resetModuleSpecifierResolverCaches();
  });

  it("reuses a resolution and performs no additional stat work for the same run", () => {
    const first = resolveCanvasFrame("run-1");
    const afterFirst = getModuleSpecifierResolverCacheStats();

    const second = resolveCanvasFrame("run-1");
    const afterSecond = getModuleSpecifierResolverCacheStats();

    expect(first?.target).toBe(
      path.join(projectRoot, "src", "features", "canvas", "domain", "canvasFrame.ts"),
    );
    expect(second).toEqual(first);
    expect(afterFirst.resolveMisses).toBe(1);
    expect(afterFirst.statMisses).toBeGreaterThan(0);
    expect(afterSecond.resolveHits).toBe(1);
    expect(afterSecond.statMisses).toBe(afterFirst.statMisses);
  });

  it("caches a negative resolution result", () => {
    const first = resolveCanvasFrame("run-1", "../domain/does-not-exist.js");
    const afterFirst = getModuleSpecifierResolverCacheStats();

    const second = resolveCanvasFrame("run-1", "../domain/does-not-exist.js");
    const afterSecond = getModuleSpecifierResolverCacheStats();

    expect(first).toMatchObject({ kind: "relative", target: null });
    expect(second).toEqual(first);
    expect(afterFirst.statMisses).toBeGreaterThan(0);
    expect(afterSecond.resolveHits).toBe(1);
    expect(afterSecond.statMisses).toBe(afterFirst.statMisses);
  });

  it("isolates filesystem stats when the resolver cache key changes", () => {
    resolveCanvasFrame("run-1");
    const afterFirst = getModuleSpecifierResolverCacheStats();

    resolveCanvasFrame("run-2");
    const afterSecond = getModuleSpecifierResolverCacheStats();

    expect(afterSecond.resolveMisses).toBe(2);
    expect(afterSecond.statMisses).toBeGreaterThan(afterFirst.statMisses);
  });

  it("resets cache entries and counters", () => {
    resolveCanvasFrame("run-1");
    expect(getModuleSpecifierResolverCacheStats().statMisses).toBeGreaterThan(0);

    resetModuleSpecifierResolverCaches();

    expect(getModuleSpecifierResolverCacheStats()).toEqual({
      statHits: 0,
      statMisses: 0,
      resolveHits: 0,
      resolveMisses: 0,
    });
  });
});
