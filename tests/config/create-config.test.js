import path from "node:path";

import { describe, expect, it } from "vitest";

import { createConfig } from "@/config/create-config.js";

describe("config paths", () => {
  it("supports a root source and omits patterns for disabled optional scopes", () => {
    const config = createConfig({
      config: {
        root: "/repo",
        paths: {
          source: ".",
          features: "features",
          packages: null,
          tests: null,
          tsconfig: "tsconfig.json",
        },
        typescript: {
          manifest: ["features/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    });
    const filePatterns = config.flatMap((entry) =>
      Array.isArray(entry?.files) ? entry.files : [],
    );

    expect(filePatterns).not.toContain(null);
    expect(filePatterns).toContain("**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
    expect(filePatterns).toContain(
      "features/*/index.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
    );
    expect(filePatterns).not.toContain("packages/**/*.{js,jsx,ts,tsx}");
    expect(filePatterns).not.toContain("test/**/*.{ts,tsx}");
  });

  it("applies package rules to package sources and accepts path-specific exceptions", () => {
    const config = createConfig({
      config: {
        root: "/repo",
        paths: { source: "client/src", packages: "packages" },
        rules: { "ARCH-021": { exceptions: ["packages/legacy/**"] } },
      },
    });
    const packageRules = config.find((entry) => entry.rules?.["local/no-private-package-imports"]);
    expect(packageRules.files).toContain("packages/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
    expect(packageRules.rules).toMatchObject({
      "local/no-private-package-imports": "error",
      "local/allowed-package-dependencies": "error",
      "local/package-layer-boundaries": "error",
    });
    expect(config).toContainEqual({
      files: ["packages/legacy/**"],
      rules: { "local/no-private-package-imports": "off" },
    });
  });

  it("scopes IMPORT-002 to paths.source and uses the configured alias", () => {
    const config = createConfig({
      config: {
        root: "/repo",
        alias: "~app",
        paths: { source: "client/source" },
      },
    });
    const importPolicy = config.find(
      (entry) => entry.rules?.["internal-import-alias/no-relative-imports"],
    );

    expect(importPolicy).toMatchObject({
      files: ["client/source/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"],
      rules: {
        "internal-import-alias/no-relative-imports": [
          "error",
          { canonicalAlias: "~app", relativePolicy: "forbid-all" },
        ],
      },
    });
  });

  it("allows IMPORT-002 to override files and canonical alias", () => {
    const config = createConfig({
      config: {
        rules: {
          "IMPORT-002": {
            options: {
              canonicalAlias: "#src/",
              files: [
                "apps/web/src/**/*.{js,jsx,ts,tsx}",
                "packages/ui/src/**/*.ts",
              ],
            },
          },
        },
      },
    });
    const importPolicy = config.find(
      (entry) => entry.rules?.["internal-import-alias/no-relative-imports"],
    );

    expect(importPolicy.files).toEqual([
      "apps/web/src/**/*.{js,jsx,ts,tsx}",
      "packages/ui/src/**/*.ts",
    ]);
    expect(importPolicy.rules["internal-import-alias/no-relative-imports"][1]).toEqual(
      { canonicalAlias: "#src", relativePolicy: "forbid-all" },
    );
  });

  it("rejects invalid IMPORT-002 options", () => {
    for (const options of [
      { unknown: true },
      { canonicalAlias: "../src" },
      { canonicalAlias: "/src" },
      { files: [] },
      { files: ["../outside/**/*.ts"] },
      { files: ["!src/generated/**"] },
    ]) {
      expect(() =>
        createConfig({ config: { rules: { "IMPORT-002": { options } } } }),
      ).toThrow(/IMPORT-002/);
    }
  });

  it("uses the configured RepoAtlas project instead of nearest-tsconfig discovery", () => {
    const root = "/repo";
    const config = createConfig({
      config: {
        root,
        paths: { tsconfig: ".repoatlas/tsconfig.json" },
        typescript: {
          manifest: ["src/**/*.ts"],
          defaultProjectFiles: [],
        },
      },
    });
    const typedConfig = config.find(
      (entry) => entry?.languageOptions?.parserOptions?.project,
    );

    expect(typedConfig.languageOptions.parserOptions.project).toBe(
      path.resolve(root, ".repoatlas/tsconfig.json"),
    );
    expect(typedConfig.languageOptions.parserOptions.projectService).toBeUndefined();
  });

  it("passes every detected TypeScript project to typed ESLint", () => {
    const root = "/repo";
    const config = createConfig({
      config: {
        root,
        paths: { source: "client/src", tsconfig: "client/tsconfig.json" },
        typescript: {
          manifest: ["client/**/*.ts"],
          lintProject: ".repoatlas/tsconfig.eslint.json",
          projects: [
            "client/tsconfig.json",
            "client/tsconfig.e2e.json",
            "client/tsconfig.scripts.json",
          ],
        },
      },
    });
    const typedConfig = config.find(
      (entry) => entry?.languageOptions?.parserOptions?.project,
    );

    expect(typedConfig.languageOptions.parserOptions.project).toBe(
      path.resolve(root, ".repoatlas/tsconfig.eslint.json"),
    );
  });
});
