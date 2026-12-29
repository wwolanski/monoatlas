/*
 * @scenario-id monoatlas-analyzer-workspace-workspace
 * @targets package:analyzer
 * @scenario selects the React application over earlier workspace packages with other UI dependencies
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: selects the React application over earlier workspace packages with other UI dependencies
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { ESLint } from "eslint";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { loadWorkspaceCustomization } from "#src/features/analysis/composition/operations/extensions.js";
import type { ValidatedTooling } from "#src/features/architecture/domain/repository-tooling-validation.types.js";
import { loadConfig } from "#src/features/configuration/composition/operations/node.js";
import { detectRepositoryLayout } from "#src/features/configuration/composition/operations/workspace.js";
import {
  CUSTOM_RULES_DIR,
  ensureCustomRulesScaffold,
} from "#src/features/seed/composition/operations/scaffold.js";

import { createFixtureConfig } from "../../support/create-config.js";

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createTemporaryRoot(prefix: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  temporaryRoots.push(root);
  return root;
}

function loadWorkspaceConfigFixture(root: string) {
  const config = loadConfig(root);
  return { ...config, tooling: config.tooling as typeof config.tooling & ValidatedTooling };
}

function readTsconfig(filePath: string) {
  const result = ts.readConfigFile(filePath, (file) => ts.sys.readFile(file));
  if (result.error) {
    throw new Error(ts.flattenDiagnosticMessageText(result.error.messageText, "\n"));
  }
  return result.config as { include?: string[]; compilerOptions: { lib?: string[] } };
}

describe("repository custom-rules scaffold", () => {
  it("selects the React application over earlier workspace packages with other UI dependencies", () => {
    const root = createTemporaryRoot("monoatlas-react-layout-");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ private: true, workspaces: ["apps/*"] }));
    for (const [name, dependencies] of [["a-other", { vue: "3.0.0", vite: "6.0.0" }], ["z-react", { react: "19.3.1", "react-dom": "19.3.1" }]] as const) {
      fs.mkdirSync(path.join(root, "apps", name, "src"), { recursive: true });
      fs.writeFileSync(path.join(root, "apps", name, "package.json"), JSON.stringify({ name, dependencies }));
    }
    expect(detectRepositoryLayout(root).source).toBe("apps/z-react/src");
    expect(detectRepositoryLayout(root, { paths: { source: "apps/a-other/src" } }).source).toBe("apps/a-other/src");
  });

  it.each(["mts", "cts"])("checks source .%s modules after init without a consumer tsconfig", async (extension) => {
    const root = createTemporaryRoot("monoatlas-source-module-extension-");
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "source-modules", type: "module" }));
    const filePath = path.join(root, "src", `value.${extension}`);
    fs.writeFileSync(filePath, "export const value: any = 1;\n");
    ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);
    const tsconfig = config.tooling.paths.tsconfig;
    if (!tsconfig) throw new Error("Missing scaffold tsconfig path");
    const projectPath = path.join(root, tsconfig);
    const parsedProject = ts.parseJsonConfigFileContent(
      readTsconfig(projectPath), ts.sys, path.dirname(projectPath),
    );
    expect(parsedProject.fileNames).toContain(filePath);
    const eslint = new ESLint({
      cwd: root, overrideConfigFile: true, overrideConfig: createFixtureConfig({ config }),
    });
    const [invalid] = await eslint.lintFiles([filePath]);
    expect(invalid.messages.filter((message) => message.fatal)).toEqual([]);
    expect(invalid.messages).toContainEqual(expect.objectContaining({ ruleId: "@typescript-eslint/no-explicit-any" }));
    const [valid] = await eslint.lintText("export const value: number = 1;\n", { filePath });
    expect(valid.messages).toEqual([]);
  });

  it("uses an existing configured root TypeScript project and its companion projects", () => {
    const root = createTemporaryRoot("monoatlas-configured-root-tsconfig-");
    fs.mkdirSync(path.join(root, "src/web"), { recursive: true });
    fs.writeFileSync(path.join(root, "tsconfig.json"), JSON.stringify({ include: ["src/web/**/*.tsx"] }));
    fs.writeFileSync(path.join(root, "tsconfig.e2e.json"), JSON.stringify({ include: ["e2e/**/*.ts"] }));

    const layout = detectRepositoryLayout(root, {
      paths: { source: "src/web", tsconfig: "tsconfig.json" },
    });

    expect(layout.usesFallbackTsconfig).toBe(false);
    expect(layout.primaryTsconfig).toBe("tsconfig.json");
    expect(layout.frontendProjects).toContain("tsconfig.json");
    expect(layout.frontendProjects).toContain("tsconfig.e2e.json");
  });

  it("rediscovers source projects when the configured TypeScript path is stale", () => {
    const root = createTemporaryRoot("monoatlas-stale-tsconfig-");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(path.join(root, "client/tsconfig.json"), JSON.stringify({ include: ["src/**/*.tsx"] }));

    const layout = detectRepositoryLayout(root, {
      paths: { source: "client/src", tsconfig: "client/missing.json" },
    });

    expect(layout.usesFallbackTsconfig).toBe(false);
    expect(layout.primaryTsconfig).toBe("client/tsconfig.json");
  });

  it("discovers a frontend inside an npm workspace outside the fixed source candidates", () => {
    const root = createTemporaryRoot("monoatlas-apps-workspace-");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      private: true,
      workspaces: { packages: ["apps/*", "packages/*", "packages/adapters/*"] },
    }));
    fs.mkdirSync(path.join(root, "apps", "web", "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "apps", "web", "package.json"), JSON.stringify({
      name: "@example/web",
      dependencies: { react: "*" },
    }));
    fs.writeFileSync(path.join(root, "apps", "web", "tsconfig.json"), "{}");
    fs.mkdirSync(path.join(root, "packages", "adapters", "canvas", "src"), { recursive: true });
    fs.writeFileSync(path.join(root, "packages", "adapters", "canvas", "package.json"), JSON.stringify({ name: "@example/canvas" }));
    ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);
    expect(config.tooling.paths.source).toBe("apps/web/src");
    expect(config.tooling.paths.packages).toBe("packages");
    expect(config.tooling.tools.typecheck.projects).toContain("apps/web/tsconfig.json");
  });

  it("creates documented defaults without overwriting repository files", async () => {
    const root = createTemporaryRoot("monoatlas-scaffold-");
    const first = ensureCustomRulesScaffold(root);
    expect(first.created.sort()).toEqual([
      "AGENTS.md",
      "README.md",
      "config.yaml",
      "config/applications.yaml",
      "config/packages.yaml",
      "config/testing.yaml",
      "config/tooling.yaml",
      "config/unmanaged.yaml",
      "config/workspaces.yaml",
      "index.js",
      "knip.json",
      "package.json",
      "sync-state.json",
      "tsconfig.json",
    ]);
    expect(first.directory).toBe(path.join(root, ".monoatlas"));
    expect(fs.readFileSync(path.join(first.directory, "README.md"), "utf8"))
      .toContain("npm install --save-dev @monoatlas/cli");
    const agentGuide = path.join(first.directory, "AGENTS.md");
    const generatedGuide = fs.readFileSync(agentGuide, "utf8");
    expect(generatedGuide).toContain("npm exec --no -- matlas check");
    expect(generatedGuide).toContain("check --since HEAD");
    expect(fs.readFileSync(path.join(first.directory, "index.js"), "utf8"))
      .not.toContain('from "@monoatlas/analyzer/extension"');
    expect(
      JSON.parse(fs.readFileSync(path.join(first.directory, "package.json"), "utf8")),
    ).toEqual({ private: true, type: "module" });
    expect(fs.readFileSync(path.join(first.directory, "config/tooling.yaml"), "utf8"))
      .toMatch(/"QUALITY-001"[\s\S]*"severity": "warning"[\s\S]*"maxLines": 999[\s\S]*"exceptions":/);
    const generatedGitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
    expect(generatedGitignore).toContain("# Keep source ports and adapters in the CodeGraph index.");
    expect(generatedGitignore).toContain("!**/application/ports/out/");
    expect(generatedGitignore).toContain("!**/infrastructure/adapters/out/");
    expect(loadWorkspaceConfigFixture(root).tooling.paths).toMatchObject({
      source: ".",
      features: null,
      packages: null,
      tests: null,
      tsconfig: ".monoatlas/tsconfig.json",
    });
    expect(loadWorkspaceConfigFixture(root).tooling.tools.typecheck).toEqual({
      enabled: false,
      projects: [".monoatlas/tsconfig.json"],
    });
    expect(
      readTsconfig(path.join(first.directory, "tsconfig.json")),
    ).toMatchObject({
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        jsx: "react-jsx",
        noEmit: true,
        skipLibCheck: true,
        types: [],
        paths: { "@/*": ["../*"] },
      },
      include: ["../**/*.ts", "../**/*.tsx", "../**/*.mts", "../**/*.cts"],
      exclude: ["../node_modules/**", "../.monoatlas/**"],
    });
    expect(
      JSON.parse(
        fs.readFileSync(path.join(first.directory, "knip.json"), "utf8"),
      ),
    ).toMatchObject({
      $schema: "https://unpkg.com/knip@6/schema.json",
      ignoreFiles: [".monoatlas/**"],
      rules: {
        files: "warn",
        exports: "warn",
        types: "warn",
        enumMembers: "warn",
        duplicates: "warn",
        dependencies: "warn",
        devDependencies: "warn",
        cycles: "warn",
        unlisted: "error",
        unresolved: "error",
      },
    });
    const entry = path.join(root, CUSTOM_RULES_DIR, "index.js");
    fs.writeFileSync(entry, "export default { name: 'kept' };\n");
    const authoredGuide = "# Local repository instructions\n";
    fs.writeFileSync(agentGuide, authoredGuide);
    const toolingPath = path.join(first.directory, "config/tooling.yaml");
    const tooling = parse(fs.readFileSync(toolingPath, "utf8")) as { rules: object };
    tooling.rules = {};
    fs.writeFileSync(toolingPath, stringify(tooling));

    const second = ensureCustomRulesScaffold(root);
    expect(second.created).toEqual([]);
    expect(fs.readFileSync(entry, "utf8")).toContain("kept");
    expect(fs.readFileSync(agentGuide, "utf8")).toBe(authoredGuide);

    fs.unlinkSync(agentGuide);
    expect(ensureCustomRulesScaffold(root).created).toEqual(["AGENTS.md"]);
    expect(fs.readFileSync(agentGuide, "utf8")).toBe(generatedGuide);

    const loaded = await loadWorkspaceCustomization(root);
    expect(loaded.extension.name).toBe("kept");
    expect(loaded.configPath).toBe(
      path.join(root, CUSTOM_RULES_DIR, "config.yaml"),
    );
    expect(loadWorkspaceConfigFixture(root).tooling.rules).toEqual({});
  });

  it("adds the CodeGraph patterns to an existing gitignore without losing its contents", () => {
    const root = createTemporaryRoot("monoatlas-codegraph-gitignore-");
    const initial = "node_modules/\r\n# Existing repository rule\r\ncustom-cache/\r\n!**/application/ports/out/\r\n";
    fs.writeFileSync(path.join(root, ".gitignore"), initial);

    const scaffold = ensureCustomRulesScaffold(root);
    const actual = fs.readFileSync(path.join(root, ".gitignore"), "utf8");

    expect(actual.startsWith(initial)).toBe(true);
    expect(actual).toContain("# Existing repository rule\r\ncustom-cache/\r\n");
    expect(actual).toContain("# Keep source ports and adapters in the CodeGraph index.\r\n");
    expect(actual).toContain("!**/application/ports/out/\r\n");
    expect(actual).toContain("!**/infrastructure/adapters/out/\r\n");
    expect(scaffold.updated).toContain(".gitignore");

    const second = ensureCustomRulesScaffold(root);
    expect(second.updated).toEqual([]);
    expect(fs.readFileSync(path.join(root, ".gitignore"), "utf8")).toBe(actual);
  });

  it("leaves complete CodeGraph opt-ins without a comment untouched", () => {
    const root = createTemporaryRoot("monoatlas-codegraph-existing-");
    const initial = "custom-cache/\n!**/application/ports/out/\n!**/infrastructure/adapters/out/\n";
    fs.writeFileSync(path.join(root, ".gitignore"), initial);

    const scaffold = ensureCustomRulesScaffold(root);

    expect(scaffold.updated).toEqual([]);
    expect(fs.readFileSync(path.join(root, ".gitignore"), "utf8")).toBe(initial);
  });

  it("detects existing optional directories and creates its own TypeScript project", () => {
    const root = createTemporaryRoot("monoatlas-layout-");
    fs.mkdirSync(path.join(root, "src/features"), { recursive: true });
    fs.mkdirSync(path.join(root, "packages"));
    fs.mkdirSync(path.join(root, "tests"));

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);

    expect(config.tooling.paths).toMatchObject({
      source: "src",
      features: "src/features",
      packages: "packages",
      tests: "tests",
      tsconfig: ".monoatlas/tsconfig.json",
    });
    expect(config.tooling.testing.roots).toEqual([
      { path: "tests", ownership: "mirrored" },
    ]);
    expect(scaffold.created).toContain("tsconfig.json");
    expect(fs.existsSync(path.join(root, ".monoatlas/tsconfig.json"))).toBe(true);
    expect(
      readTsconfig(path.join(root, ".monoatlas/tsconfig.json")),
    ).toMatchObject({
      include: [
        "../src/**/*.ts",
        "../src/**/*.tsx",
        "../src/**/*.mts",
        "../src/**/*.cts",
        "../src/features/**/*.ts",
        "../src/features/**/*.tsx",
        "../src/features/**/*.mts",
        "../src/features/**/*.cts",
        "../packages/**/*.ts",
        "../packages/**/*.tsx",
        "../packages/**/*.mts",
        "../packages/**/*.cts",
        "../tests/**/*.ts",
        "../tests/**/*.tsx",
        "../tests/**/*.mts",
        "../tests/**/*.cts",
      ],
    });
  });

  it("detects multiple external and feature-mirrored test conventions", () => {
    const root = createTemporaryRoot("monoatlas-test-layout-");
    fs.mkdirSync(path.join(root, "src/features/canvas"), { recursive: true });
    fs.mkdirSync(path.join(root, "src/features/timeline"), { recursive: true });
    fs.mkdirSync(path.join(root, "test/canvas"), { recursive: true });
    fs.mkdirSync(path.join(root, "tests/unit/timeline"), { recursive: true });
    fs.mkdirSync(path.join(root, "e2e/specs"), { recursive: true });

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);

    expect(config.tooling.paths.tests).toBe("test");
    expect(config.tooling.testing.roots).toEqual([
      { path: "test", ownership: "mirrored" },
      { path: "tests", ownership: "mirrored" },
      { path: "tests/unit", ownership: "mirrored" },
      { path: "e2e", ownership: "external" },
    ]);
    expect(readTsconfig(path.join(scaffold.directory, "tsconfig.json")).include)
      .toEqual(expect.arrayContaining([
        "../test/**/*.ts",
        "../tests/**/*.ts",
        "../tests/unit/**/*.ts",
        "../e2e/**/*.ts",
      ]));
  });

  it("detects a nested package for Knip and its type declarations", () => {
    const root = createTemporaryRoot("monoatlas-monorepo-");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.mkdirSync(path.join(root, "client/node_modules/@types"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "client", private: true }),
    );

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);

    expect(config.tooling.tools.knip.directory).toBe("client");
    expect(fs.readFileSync(path.join(scaffold.directory, "config/tooling.yaml"), "utf8"))
      .toContain('"directory": "client"');
    expect(readTsconfig(path.join(scaffold.directory, "tsconfig.json")))
      .toMatchObject({
        compilerOptions: {
          typeRoots: [
            "../client/node_modules/@types",
            "../client/node_modules",
          ],
          types: [],
          paths: { "@/*": ["../client/src/*"] },
        },
      });
  });

  it("prefers the package owning nested sources over a workspace root", () => {
    const root = createTemporaryRoot("monoatlas-workspace-owner-");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ private: true, workspaces: ["client"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({
        name: "client",
        private: true,
        devDependencies: { "@types/node": "latest", "@types/react": "latest" },
      }),
    );
    fs.writeFileSync(
      path.join(root, "client/tsconfig.json"),
      JSON.stringify({ compilerOptions: { types: ["node", "vite/client"] } }),
    );

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);
    expect(scaffold.created).not.toContain("tsconfig.json");
    expect(scaffold.created).toContain("tsconfig.eslint.json");
    expect(config.tooling.paths.tsconfig).toBe("client/tsconfig.json");
    expect(config.tooling.typescript.projects).toEqual(["client/tsconfig.json"]);
    expect(config.tooling.typescript.lintProject).toBe(
      ".monoatlas/tsconfig.eslint.json",
    );
    expect(config.tooling.tools.typecheck).toMatchObject({
      enabled: true,
      projects: ["client/tsconfig.json"],
    });
    expect(config.tooling.tools.knip.directory).toBeNull();
  });

  it("discovers pnpm workspace patterns alongside pnpm 12 build approvals", () => {
    const root = createTemporaryRoot("monoatlas-pnpm-workspace-layout-");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      name: "duelframe",
      private: true,
      packageManager: "pnpm@12.18.0",
    }));
    fs.writeFileSync(path.join(root, "pnpm-workspace.yaml"), [
      "packages:",
      "  - client",
      "  - server",
      "  - packages/world-*",
      "  - '!packages/world-legacy'",
      "allowBuilds:",
      "  esbuild: true",
      "",
    ].join("\n"));
    for (const [directory, manifest] of [
      ["client", { name: "@duelframe/client", dependencies: { react: "^19.0.0" } }],
      ["server", { name: "@duelframe/server" }],
      ["packages/world-engine", { name: "@duelframe/world-engine" }],
      ["packages/world-legacy", { name: "@duelframe/world-legacy" }],
    ] as const) {
      fs.mkdirSync(path.join(root, directory, "src"), { recursive: true });
      fs.writeFileSync(path.join(root, directory, "package.json"), JSON.stringify(manifest));
      fs.writeFileSync(path.join(root, directory, "tsconfig.json"), JSON.stringify({ include: ["src"] }));
    }

    const layout = detectRepositoryLayout(root);

    expect(layout.workspacePatterns).toEqual(["client", "server", "packages/world-*", "!packages/world-legacy"]);
    expect(layout.workspaceDirectories).toEqual(["client", "packages/world-engine", "server"]);
    expect(layout.source).toBe("client/src");
    expect(layout.knipDirectory).toBeNull();

    const visiblePaths = new Set([
      "client", "client/package.json", "client/src", "client/tsconfig.json",
      "packages", "packages/world-engine", "packages/world-engine/package.json",
      "packages/world-engine/src", "packages/world-engine/tsconfig.json",
      "pnpm-workspace.yaml", "package.json",
    ]);
    const visibleLayout = detectRepositoryLayout(root, {
      visiblePath: (relativePath) => visiblePaths.has(relativePath),
    });
    expect(visibleLayout.workspaceDirectories).toEqual(["client", "packages/world-engine"]);
    expect(visibleLayout.typescriptProjects).not.toContain("server/tsconfig.json");
  });

  it("adopts all frontend TS projects and records shared and unmanaged scopes", () => {
    const root = createTemporaryRoot("monoatlas-frontend-projects-");
    for (const directory of [
      "client/src",
      "client/e2e",
      "client/scripts",
      "tests",
      "packages/shared/src",
      "server/src",
      "extension/src",
    ]) {
      fs.mkdirSync(path.join(root, directory), { recursive: true });
    }
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ private: true, workspaces: ["client", "server", "packages/*"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "frontend", private: true }),
    );
    fs.writeFileSync(
      path.join(root, "client/tsconfig.json"),
      JSON.stringify({ include: ["src/**/*.ts", "src/**/*.tsx"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/tsconfig.e2e.json"),
      JSON.stringify({ extends: "./tsconfig.json", include: ["playwright.config.ts", "e2e/**/*.ts"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/tsconfig.scripts.json"),
      JSON.stringify({ extends: "./tsconfig.json", include: ["scripts/**/*.ts"] }),
    );
    fs.writeFileSync(
      path.join(root, "packages/shared/tsconfig.json"),
      JSON.stringify({ include: ["src/**/*.ts"] }),
    );
    fs.writeFileSync(
      path.join(root, "packages/shared/tsconfig.build.json"),
      JSON.stringify({ extends: "./tsconfig.json" }),
    );
    fs.writeFileSync(
      path.join(root, "tests/tsconfig.json"),
      JSON.stringify({ include: ["**/*.ts"] }),
    );

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);
    const knip = JSON.parse(
      fs.readFileSync(path.join(scaffold.directory, "knip.json"), "utf8"),
    ) as { ignoreWorkspaces: string[] };

    expect(scaffold.created).not.toContain("tsconfig.json");
    expect(scaffold.created).toContain("tsconfig.eslint.json");
    expect(config.tooling.paths).toMatchObject({
      source: "client/src",
      packages: "packages",
      tsconfig: "client/tsconfig.json",
    });
    expect(config.tooling.typescript.projects).toEqual([
      "client/tsconfig.json",
      "client/tsconfig.e2e.json",
      "client/tsconfig.scripts.json",
      "tests/tsconfig.json",
      "packages/shared/tsconfig.json",
    ]);
    expect(config.tooling.typescript.lintProject).toBe(
      ".monoatlas/tsconfig.eslint.json",
    );
    expect(
      readTsconfig(path.join(scaffold.directory, "tsconfig.eslint.json")),
    ).toMatchObject({
      extends: "../client/tsconfig.json",
      compilerOptions: { noEmit: true },
      include: expect.arrayContaining([
        "../client/src/**/*.ts",
        "../client/e2e/**/*.ts",
        "../client/scripts/**/*.ts",
        "../packages/**/*.ts",
      ]),
    });
    expect(config.tooling.tools.typecheck.projects).toEqual([
      "client/tsconfig.json",
      "client/tsconfig.e2e.json",
      "client/tsconfig.scripts.json",
      "tests/tsconfig.json",
      "packages/shared/tsconfig.json",
    ]);
    expect(config.tooling.rules).toHaveProperty("QUALITY-001");
    expect(config.tooling.typescript.manifest).toEqual(
      expect.arrayContaining([
        "client/playwright.config.ts",
        "client/e2e/**/*.ts",
        "client/scripts/**/*.ts",
      ]),
    );
    expect(config.tooling.ignores).not.toEqual(
      expect.arrayContaining(["server/**", "extension/**"]),
    );
    expect(knip.ignoreWorkspaces).toEqual(["server", "extension"]);
  });

  it("keeps workspace membership separate from the configured package-scope TypeScript inventory", () => {
    const root = createTemporaryRoot("monoatlas-deep-package-inventory-");
    const workspace = "packages/group/a/b/c/workspace";
    const policyOnly = "packages/group/a/b/c/policy-only";
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      private: true,
      workspaces: ["packages/**/workspace"],
    }));
    for (const [directory, name] of [[workspace, "@example/workspace"], [policyOnly, "@example/policy-only"]]) {
      fs.mkdirSync(path.join(root, directory), { recursive: true });
      fs.writeFileSync(path.join(root, directory, "package.json"), JSON.stringify({ name }));
      fs.writeFileSync(path.join(root, directory, "tsconfig.json"), JSON.stringify({ include: ["src/**/*.ts"] }));
    }

    const scaffold = ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);
    const knip = JSON.parse(fs.readFileSync(path.join(scaffold.directory, "knip.json"), "utf8")) as { workspaces: Record<string, unknown> };

    expect(config.tooling.paths.packages).toBe("packages");
    expect(config.tooling.typescript.projects).toEqual(expect.arrayContaining([
      `${workspace}/tsconfig.json`,
      `${policyOnly}/tsconfig.json`,
    ]));
    expect(Object.keys(knip.workspaces)).toEqual([workspace]);
  });

  it("reports malformed package manifests selected by npm workspace patterns", () => {
    const root = createTemporaryRoot("monoatlas-malformed-workspace-package-");
    fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({
      private: true,
      workspaces: ["packages/*"],
    }));
    const malformed = path.join(root, "packages", "broken");
    fs.mkdirSync(malformed, { recursive: true });
    fs.writeFileSync(path.join(malformed, "package.json"), "{");

    expect(() => detectRepositoryLayout(root))
      .toThrow(/Invalid package manifest.*packages\/broken\/package\.json/);
  });

  it("prefers a named frontend workspace over an unrelated root src", () => {
    const root = createTemporaryRoot("monoatlas-frontend-score-");
    fs.mkdirSync(path.join(root, "src"));
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ name: "tooling", workspaces: ["client"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({ name: "frontend", dependencies: { react: "latest" } }),
    );
    fs.writeFileSync(path.join(root, "client/tsconfig.json"), "{}\n");

    ensureCustomRulesScaffold(root);

    expect(loadWorkspaceConfigFixture(root).tooling.paths.source).toBe("client/src");
  });

  it.each(["frontend/src", "web/src", "www/src"])(
    "detects %s as a source root",
    (source) => {
      const root = createTemporaryRoot("monoatlas-nested-source-layout-");
      fs.mkdirSync(path.join(root, source), { recursive: true });

      const scaffold = ensureCustomRulesScaffold(root);
      const config = loadWorkspaceConfigFixture(root);

      expect(config.tooling.paths.source).toBe(source);
      expect(fs.readFileSync(path.join(scaffold.directory, "config/tooling.yaml"), "utf8"))
        .toContain(`"source": "${source}"`);
      expect(readTsconfig(path.join(scaffold.directory, "tsconfig.json")))
        .toMatchObject({
          include: [`../${source}/**/*.ts`, `../${source}/**/*.tsx`, `../${source}/**/*.mts`, `../${source}/**/*.cts`],
        });
    },
  );

  it("detects test roots next to a nested source directory", () => {
    const root = createTemporaryRoot("monoatlas-nested-tests-");
    fs.mkdirSync(path.join(root, "client/src/features/editor"), {
      recursive: true,
    });
    fs.mkdirSync(path.join(root, "client/tests/editor"), { recursive: true });

    ensureCustomRulesScaffold(root);
    const config = loadWorkspaceConfigFixture(root);

    expect(config.tooling.paths.tests).toBe("client/tests");
    expect(config.tooling.testing.roots).toEqual([
      { path: "client/tests", ownership: "mirrored" },
    ]);
  });

  it("upgrades only the old generated defaults", () => {
    const root = createTemporaryRoot("monoatlas-migrate-");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    const first = ensureCustomRulesScaffold(root);
    const oldIndex = [
      'import { defineRepoExtension } from "@monoatlas/analyzer/extension";',
      "",
      "export default defineRepoExtension({",
      '  name: "repository-custom-rules",',
      "});",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(first.directory, "index.js"), oldIndex);
    fs.writeFileSync(
      path.join(first.directory, "tsconfig.json"),
      JSON.stringify({
        $schema: "https://json.schemastore.org/tsconfig",
        compilerOptions: { noEmit: true, skipLibCheck: true },
        include: ["../client/src/**/*.ts", "../client/src/**/*.tsx"],
        exclude: ["../node_modules/**", "../.monoatlas/**"],
      }),
    );

    const second = ensureCustomRulesScaffold(root);

    expect(second.updated.sort()).toEqual(["index.js", "tsconfig.json"]);
    expect(fs.readFileSync(path.join(first.directory, "index.js"), "utf8"))
      .not.toContain('from "@monoatlas/analyzer/extension"');
    expect(readTsconfig(path.join(first.directory, "tsconfig.json")))
      .toMatchObject({
        compilerOptions: { target: "ES2022", strict: true, jsx: "react-jsx" },
      });
  });

  it("upgrades the previous portable tsconfig without overwriting custom options", () => {
    const root = createTemporaryRoot("monoatlas-portable-tsconfig-migrate-");
    fs.mkdirSync(path.join(root, "client/src"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "package.json"),
      JSON.stringify({ private: true, workspaces: ["client"] }),
    );
    fs.writeFileSync(
      path.join(root, "client/package.json"),
      JSON.stringify({
        name: "client",
        private: true,
        devDependencies: { "@types/node": "latest" },
      }),
    );
    const first = ensureCustomRulesScaffold(root);
    const tsconfigPath = path.join(first.directory, "tsconfig.json");
    const previousDefault = {
      $schema: "https://json.schemastore.org/tsconfig",
      compilerOptions: {
        target: "ES2022",
        module: "ESNext",
        moduleResolution: "Bundler",
        strict: true,
        jsx: "preserve",
        noEmit: true,
        skipLibCheck: true,
        typeRoots: ["../client/node_modules/@types"],
      },
      include: ["../client/src/**/*.ts", "../client/src/**/*.tsx"],
      exclude: ["../node_modules/**", "../.monoatlas/**"],
    };
    fs.writeFileSync(
      tsconfigPath,
      `// Previous generated JSONC default.\n${JSON.stringify(previousDefault)}`,
    );

    const upgraded = ensureCustomRulesScaffold(root);

    expect(upgraded.updated).toContain("tsconfig.json");
    expect(readTsconfig(tsconfigPath).compilerOptions).toMatchObject({
      types: ["node"],
      typeRoots: [
        "../client/node_modules/@types",
        "../client/node_modules",
        "../node_modules/@types",
        "../node_modules",
      ],
      paths: { "@/*": ["../client/src/*"] },
    });

    const customized = readTsconfig(tsconfigPath);
    customized.compilerOptions.lib = ["ES2022"];
    fs.writeFileSync(tsconfigPath, JSON.stringify(customized));
    expect(ensureCustomRulesScaffold(root).updated).not.toContain("tsconfig.json");
    expect(readTsconfig(tsconfigPath).compilerOptions.lib).toEqual(["ES2022"]);
  });
});
