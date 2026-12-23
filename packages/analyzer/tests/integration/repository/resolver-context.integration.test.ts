/*
 * @scenario-id monoatlas-analyzer-repository-resolver-context
 * @targets package:analyzer
 * @scenario observes package entrypoint additions, changes, and removals in fresh contexts
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: observes package entrypoint additions, changes, and removals in fresh contexts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { createResolverContext } from "#src/features/repository/application/resolver-context.js";
import { packageForFile, packageForSpecifier } from "#src/features/repository/composition/operations/observations.js";
import { isDesignatedPublicApi } from "#src/features/repository/composition/operations/typescript.js";

const temporaryRoots: string[] = [];

function makeRepository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-context-"));
  temporaryRoots.push(root);
  return root;
}

function writeFile(root: string, relativePath: string, contents = "") {
  const filename = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function writeManifest(root: string, relativePath: string, manifest: unknown) {
  return writeFile(root, relativePath, JSON.stringify(manifest));
}

function packageSettings(root: string, overrides = {}) {
  return {
    root,
    paths: { packages: "packages" },
    ...overrides,
  };
}

function publicApiOptions(root: string, resolverContext: ReturnType<typeof createResolverContext>) {
  return { root, resolverContext };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe("repository resolver context lifetimes", () => {
  it("reuses repository selection within a context and separates policy settings", () => {
    const root = makeRepository();
    writeManifest(root, "packages/alpha/package.json", { name: "@example/alpha" });
    writeManifest(root, "packages/beta/package.json", { name: "@example/beta" });
    writeFile(root, ".gitignore", "packages/beta/\n");
    const context = createResolverContext();
    const settings = packageSettings(root, { resolverContext: context });
    const readDirectory = vi.spyOn(fs, "readdirSync");
    try {
      expect(packageForSpecifier("@example/alpha", settings, root)?.name).toBe("@example/alpha");
      const afterFirst = readDirectory.mock.calls.length;
      expect(afterFirst).toBeGreaterThan(0);
      expect(packageForSpecifier("@example/beta", settings, root)).toBeNull();
      expect(readDirectory.mock.calls.length).toBe(afterFirst);
      expect(packageForSpecifier("@example/beta", { ...settings, respectGitignore: false }, root)?.name).toBe("@example/beta");
      expect(packageForSpecifier("@example/beta", { ...settings, respectGitignore: false, ignores: ["packages/beta/**"] }, root)).toBeNull();
      const otherRoot = makeRepository();
      writeManifest(otherRoot, "packages/alpha/package.json", { name: "@other/alpha" });
      expect(packageForSpecifier("@other/alpha", packageSettings(otherRoot, { resolverContext: context }), otherRoot)?.name).toBe("@other/alpha");
      writeFile(root, ".gitignore", "");
      expect(packageForSpecifier("@example/beta", settings, root)).toBeNull();
      expect(packageForSpecifier("@example/beta", packageSettings(root, { resolverContext: createResolverContext() }), root)?.name).toBe("@example/beta");
    } finally {
      readDirectory.mockRestore();
    }
  });
  it("observes package entrypoint additions, changes, and removals in fresh contexts", () => {
    const root = makeRepository();
    const firstEntrypoint = writeFile(root, "packages/core/src/index.ts");
    const nextEntrypoint = writeFile(root, "packages/core/src/public.ts");
    const context = createResolverContext();
    const options = publicApiOptions(root, context);
    writeManifest(root, "packages/core/package.json", {
      name: "@example/core",
      exports: { ".": "./src/index.ts" },
    });

    expect(isDesignatedPublicApi(firstEntrypoint, root, options)).toBe(true);
    expect(isDesignatedPublicApi(nextEntrypoint, root, options)).toBe(false);

    writeManifest(root, "packages/core/package.json", {
      name: "@example/core",
      exports: { ".": "./src/public.ts" },
    });
    expect(isDesignatedPublicApi(firstEntrypoint, root, options)).toBe(true);
    expect(isDesignatedPublicApi(firstEntrypoint, root, publicApiOptions(root, createResolverContext()))).toBe(false);
    expect(isDesignatedPublicApi(nextEntrypoint, root, publicApiOptions(root, createResolverContext()))).toBe(true);

    fs.unlinkSync(path.join(root, "packages/core/package.json"));
    expect(isDesignatedPublicApi(nextEntrypoint, root, options)).toBe(false);
    expect(isDesignatedPublicApi(nextEntrypoint, root, publicApiOptions(root, createResolverContext()))).toBe(false);
  });

  it("caches a missing package manifest only for its context", () => {
    const root = makeRepository();
    const entrypoint = writeFile(root, "packages/core/src/index.ts");
    const context = createResolverContext();
    const options = publicApiOptions(root, context);

    expect(isDesignatedPublicApi(entrypoint, root, options)).toBe(false);
    writeManifest(root, "packages/core/package.json", {
      name: "@example/core",
      main: "./src/index.ts",
    });

    expect(isDesignatedPublicApi(entrypoint, root, options)).toBe(false);
    expect(isDesignatedPublicApi(entrypoint, root, publicApiOptions(root, createResolverContext()))).toBe(true);
  });

  it("keeps package inventories within each context while fresh runs see additions, removals, and renames", () => {
    const root = makeRepository();
    const alphaRoot = "packages/alpha";
    const alphaManifest = `${alphaRoot}/package.json`;
    writeManifest(root, alphaManifest, { name: "@example/alpha" });
    const oldContext = createResolverContext();
    const settings = packageSettings(root, { resolverContext: oldContext });

    expect(packageForSpecifier("@example/alpha", settings, root)?.relative).toBe(alphaRoot);
    expect(packageForSpecifier("@example/beta", settings, root)).toBeNull();
    writeManifest(root, "packages/beta/package.json", { name: "@example/beta" });
    expect(packageForSpecifier("@example/beta", settings, root)).toBeNull();
    expect(packageForSpecifier("@example/beta", packageSettings(root, { resolverContext: createResolverContext() }), root)?.relative).toBe("packages/beta");
    const betaContext = createResolverContext();
    const betaSettings = packageSettings(root, { resolverContext: betaContext });
    expect(packageForSpecifier("@example/beta", betaSettings, root)?.name).toBe("@example/beta");

    writeManifest(root, alphaManifest, { name: "@example/renamed" });
    expect(packageForSpecifier("@example/alpha", settings, root)?.name).toBe("@example/alpha");
    expect(packageForSpecifier("@example/renamed", packageSettings(root, { resolverContext: createResolverContext() }), root)?.relative).toBe(alphaRoot);

    fs.rmSync(path.join(root, "packages/beta"), { recursive: true });
    expect(packageForSpecifier("@example/beta", betaSettings, root)?.name).toBe("@example/beta");
    expect(packageForSpecifier("@example/beta", packageSettings(root, { resolverContext: createResolverContext() }), root)).toBeNull();
  });

  it("applies package export and policy changes to the relevant new observations", () => {
    const root = makeRepository();
    const packageRoot = "packages/core";
    const filename = writeFile(root, `${packageRoot}/src/index.ts`);
    writeManifest(root, `${packageRoot}/package.json`, {
      name: "@example/core",
      exports: { ".": "./src/index.ts", "./internal": null },
    });
    const context = createResolverContext();
    const settings = packageSettings(root, { resolverContext: context });
    const initiallyPublic = packageForSpecifier("@example/core", settings, root);

    expect(initiallyPublic?.manifest.exports as Record<string, unknown>).toHaveProperty(["./internal"], null);
    expect(packageForFile(filename, settings, root)?.name).toBe("@example/core");
    writeManifest(root, `${packageRoot}/package.json`, {
      name: "@example/core",
      exports: { ".": "./src/index.ts", "./internal": "./src/internal.ts" },
    });
    // The package inventory is cached for this run; a new run reads the updated manifest.
    expect(packageForSpecifier("@example/core", settings, root)?.manifest.exports as Record<string, unknown>).toHaveProperty(["./internal"], null);
    expect(packageForSpecifier("@example/core", packageSettings(root, { resolverContext: createResolverContext() }), root)?.manifest.exports as Record<string, unknown>).toHaveProperty(["./internal"], "./src/internal.ts");

    const disabled = packageSettings(root, {
      resolverContext: context,
      packagePolicy: { enabled: false },
    });
    expect(packageForFile(filename, disabled, root)).toBeNull();
    expect(packageForFile(filename, packageSettings(root, { resolverContext: createResolverContext() }), root)?.name).toBe("@example/core");
  });

  it("isolates two repositories and interleaved contexts", () => {
    const firstRoot = makeRepository();
    const secondRoot = makeRepository();
    writeManifest(firstRoot, "packages/shared/package.json", { name: "@first/shared" });
    writeManifest(secondRoot, "packages/shared/package.json", { name: "@second/shared" });
    const firstContext = createResolverContext();
    const secondContext = createResolverContext();
    const firstSettings = packageSettings(firstRoot, { resolverContext: firstContext });
    const secondSettings = packageSettings(secondRoot, { resolverContext: secondContext });

    expect(packageForSpecifier("@first/shared", firstSettings, firstRoot)?.name).toBe("@first/shared");
    expect(packageForSpecifier("@second/shared", secondSettings, secondRoot)?.name).toBe("@second/shared");
    writeManifest(firstRoot, "packages/shared/package.json", { name: "@first/renamed" });
    expect(packageForSpecifier("@first/shared", firstSettings, firstRoot)?.name).toBe("@first/shared");
    expect(packageForSpecifier("@first/renamed", packageSettings(firstRoot, { resolverContext: createResolverContext() }), firstRoot)?.name).toBe("@first/renamed");
    expect(packageForSpecifier("@second/shared", secondSettings, secondRoot)?.name).toBe("@second/shared");
  });

  it("keeps calls without an explicit context fresh even when settings are reused", () => {
    const root = makeRepository();
    const settings = packageSettings(root);
    expect(packageForSpecifier("@example/later", settings, root)).toBeNull();
    writeManifest(root, "packages/later/package.json", {
      name: "@example/later",
      exports: { ".": "./src/index.ts" },
    });
    expect(packageForSpecifier("@example/later", settings, root)?.name).toBe("@example/later");

    const entrypoint = writeFile(root, "packages/later/src/index.ts");
    const options = { root };
    expect(isDesignatedPublicApi(entrypoint, root, options)).toBe(true);
    fs.rmSync(path.join(root, "packages/later/package.json"));
    expect(isDesignatedPublicApi(entrypoint, root, options)).toBe(false);
  });
});
