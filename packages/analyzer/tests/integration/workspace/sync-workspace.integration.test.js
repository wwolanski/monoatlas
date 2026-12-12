/*
 * @scenario-id monoatlas-analyzer-workspace-sync-workspace
 * @targets package:analyzer
 * @scenario preserves declared application ownership and tooling paths during sync
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: preserves declared application ownership and tooling paths during sync
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parse, stringify } from "yaml";

import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { repositoryConfigurationCatalog } from "#src/features/architecture/domain/repository-configuration.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { loadConfig } from "#src/features/configuration/infrastructure/adapters/out/load-config.js";
import { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
import { ensureCustomRulesScaffold } from "#src/features/seed/infrastructure/adapters/out/workspace/scaffold.js";
import { syncWorkspace } from "#src/features/seed/infrastructure/adapters/out/workspace/sync-workspace.js";

const roots = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root, file, contents) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof contents === "string" ? contents : JSON.stringify(contents, null, 2));
}

function read(root, file) {
  return fs.readFileSync(path.join(root, ".monoatlas", file), "utf8");
}

function editConfig(root, edit) {
  const config = readRepositoryConfiguration(parse(read(root, "config.yaml")));
  edit(config);
  write(root, ".monoatlas/config.yaml", stringify(authorRepositoryConfiguration(config)));
}

function createRoot({ fallback = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-sync-"));
  roots.push(root);
  write(root, "package.json", { private: true, workspaces: ["client", "packages/*"] });
  write(root, "client/package.json", { name: "client", dependencies: { react: "*" } });
  write(root, "client/src/main.tsx", "export {};\n");
  write(root, "client/index.html", '<script type="module" src="/src/main.tsx"></script>');
  if (!fallback) write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
  ensureCustomRulesScaffold(root);
  return root;
}

function addPackage(root, name) {
  write(root, `packages/${name}/package.json`, { name: `@example/${name}`, exports: { ".": "./src/index.ts" } });
  write(root, `packages/${name}/src/index.ts`, "export {};\n");
  write(root, `packages/${name}/tsconfig.json`, { include: ["src/**/*.ts"] });
}

function declareTestingOwner(config, owner) {
  if (!config.testingSystem) throw new Error("The sync fixture requires its initialized testingSystem declaration.");
  if (config.testingSystem.owners.some((entry) => entry.owner === owner)) return;
  config.testingSystem.owners.push({ owner, sourceRoots: ["src"], testRoot: "tests", management: "unmanaged",
    reason: "This fixture exercises workspace metadata and typecheck discovery only; it does not declare a test suite." });
}

function declarePackageOwner(root, name, packageRoot = `packages/${name}`, packageName = `@example/${name}`) {
  editConfig(root, (config) => {
    config.workspaces[name] = {
      root: packageRoot,
      manifest: `${packageRoot}/package.json`,
    };
    config.packages[name] = {
      workspaceId: name,
      name: packageName,
      capabilities: ["node"],
      policy: {
        enabled: true,
        layout: "flat",
        layers: structuredClone(repositoryConfigurationCatalog.packageLayers),
        sourceEntrypoints: [],
        allowedDependencies: null,
        enforcePublicImports: true,
        typeLocality: false,
      },
    };
    declareTestingOwner(config, `package:${name}`);
  });
}

function setPriorToolingPaths(root, paths) {
  const statePath = path.join(root, ".monoatlas/sync-state.json");
  const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  state.files["config.yaml"].tooling.paths = paths;
  write(root, ".monoatlas/sync-state.json", state);
}

function snapshot(root) {
  return Object.fromEntries(fs.readdirSync(path.join(root, ".monoatlas")).map((name) => [name, {
    source: read(root, name),
    mtime: fs.statSync(path.join(root, ".monoatlas", name)).mtimeMs,
    mode: fs.statSync(path.join(root, ".monoatlas", name)).mode & 0o7777,
  }]));
}

describe("workspace synchronization", () => {
  it("preserves declared application ownership and tooling paths during sync", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-sync-application-"));
    roots.push(root);
    seedWorkspace(root, { featureName: "orders", applications: { storefront: { kind: "react-client", root: "apps/storefront" } } });
    const before = parse(read(root, "config.yaml"));
    expect(before.workspaces.storefront).toEqual({ root: "apps/storefront", manifest: "apps/storefront/package.json" });
    expect(before.applications.storefront).toMatchObject({
      workspaceId: "storefront",
      profile: { id: "react-client", version: 1 },
      architecture: { features: { orders: expect.any(Object) } },
    });
    expect(before.applications.storefront).not.toHaveProperty("units");
    expect(before.tooling.paths).toMatchObject({
      source: "apps/storefront/src",
      features: "apps/storefront/src/features",
      tests: "apps/storefront/tests",
    });

    syncWorkspace(root);

    const after = parse(read(root, "config.yaml"));
    expect(after.applications).toEqual(before.applications);
    expect(after.tooling.paths).toEqual(before.tooling.paths);
    expect(loadConfig(root).model.applications[0].paths).toMatchObject({
      source: "apps/storefront/src",
      tests: "apps/storefront/tests",
    });
  });

  it("does not rewrite an unchanged initialization", () => {
    const root = createRoot();
    const before = snapshot(root);
    expect(syncWorkspace(root)).toMatchObject({ files: [], changes: [], baselineMissing: false });
    expect(snapshot(root)).toEqual(before);
  });

  it("reconciles included configuration values and writes only the changed fragment", () => {
    const root = createRoot();
    addPackage(root, "contract");
    editConfig(root, (config) => {
      config.workspaces.contract = {
        root: "packages/contract",
        manifest: "packages/contract/package.json",
      };
      config.packages.contract = {
        workspaceId: "contract",
        name: "@example/contract",
        capabilities: ["node"],
        policy: {
          enabled: true,
          layout: "flat",
          layers: structuredClone(repositoryConfigurationCatalog.packageLayers),
          sourceEntrypoints: [],
          allowedDependencies: null,
          enforcePublicImports: true,
          typeLocality: false,
        },
      };
      declareTestingOwner(config, "package:contract");
    });

    const config = parse(read(root, "config.yaml"));
    const tooling = config.tooling;
    delete config.tooling;
    write(root, ".monoatlas/config.yaml", `${stringify(config)}tooling: !include config/tooling.yaml\n`);
    write(root, ".monoatlas/config/tooling.yaml", stringify(tooling));
    const entrypointBefore = read(root, "config.yaml");
    const toolingBefore = read(root, "config/tooling.yaml");

    const dryRun = syncWorkspace(root, { dryRun: true });

    expect(dryRun.files).toContain(".monoatlas/config/tooling.yaml");
    expect(dryRun.files).not.toContain(".monoatlas/config.yaml");
    expect(dryRun.changes).toContainEqual(expect.objectContaining({
      file: ".monoatlas/config/tooling.yaml", field: "tooling.paths",
    }));
    expect(read(root, "config.yaml")).toBe(entrypointBefore);
    expect(read(root, "config/tooling.yaml")).toBe(toolingBefore);

    syncWorkspace(root);

    expect(loadConfig(root).tooling.paths.packages).toBe("packages");
    expect(loadConfig(root).tooling.tools.typecheck.projects).toContain("packages/contract/tsconfig.json");
    expect(read(root, "config.yaml")).toBe(entrypointBefore);
    expect(read(root, "config/tooling.yaml")).not.toBe(toolingBefore);
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("adds new packages to paths, both TS project lists, typed ESLint and Knip", () => {
    const root = createRoot();
    addPackage(root, "contract");
    declarePackageOwner(root, "contract");
    const sync = syncWorkspace(root);
    const config = loadConfig(root);
    expect(config.tooling.paths.packages).toBe("packages");
    expect(config.tooling.typescript.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.tools.typecheck.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.typescript.manifest).toContain("packages/**/*.mts");
    expect(JSON.parse(read(root, "knip.json")).workspaces["packages/contract"].entry).toEqual(["src/index.ts"]);
    expect(ts.parseConfigFileTextToJson("lint.json", read(root, "tsconfig.eslint.json")).config.include)
      .toContain("../packages/contract/src/**/*.ts");
    expect(sync.files).toContain(".monoatlas/sync-state.json");
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("discovers declared package TS metadata when the optional packages path stays null", () => {
    const root = createRoot();
    addPackage(root, "contract");
    declarePackageOwner(root, "contract");
    write(root, "package.json", { private: true, workspaces: ["client", "apps/*", "packages/*"] });
    write(root, "apps/admin/package.json", { name: "@example/admin", dependencies: { react: "*" } });
    write(root, "apps/admin/src/main.tsx", "export {};\n");
    write(root, "apps/admin/tsconfig.json", { include: ["src/**/*.tsx"] });
    editConfig(root, (config) => {
      config.tooling.paths.packages = null;
      config.workspaces.admin = { root: "apps/admin", manifest: "apps/admin/package.json" };
      config.applications.admin = { ...structuredClone(config.applications.client), workspaceId: "admin" };
      declareTestingOwner(config, "application:admin");
    });
    // Match a prior baseline with no packages path, where null is an authored choice.
    setPriorToolingPaths(root, {});
    const before = loadConfig(root).model;

    syncWorkspace(root);

    const config = loadConfig(root);
    for (const key of ["workspaces", "applications", "packages", "unmanaged"]) {
      expect(config.model[key]).toEqual(before[key]);
    }
    expect(config.tooling.paths.packages).toBeNull();
    expect(config.tooling.typescript.projects).toContain("apps/admin/tsconfig.json");
    expect(config.tooling.tools.typecheck.projects).toContain("apps/admin/tsconfig.json");
    expect(config.tooling.typescript.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.tools.typecheck.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.typescript.manifest).toContain("packages/contract/src/**/*.ts");
  });

  it("does not adopt unmanaged or undeclared package TS projects from the packages path", () => {
    const root = createRoot();
    for (const name of ["contract", "legacy", "orphan"]) addPackage(root, name);
    declarePackageOwner(root, "contract");
    editConfig(root, (config) => {
      config.workspaces.legacy = {
        root: "packages/legacy",
        manifest: "packages/legacy/package.json",
      };
      config.unmanaged.legacy = { workspaceId: "legacy", reason: "Outside managed architecture." };
      config.tooling.paths.packages = "packages";
    });

    syncWorkspace(root);

    const config = loadConfig(root);
    for (const projects of [config.tooling.typescript.projects, config.tooling.tools.typecheck.projects]) {
      expect(projects).toContain("packages/contract/tsconfig.json");
      expect(projects).not.toContain("packages/legacy/tsconfig.json");
      expect(projects).not.toContain("packages/orphan/tsconfig.json");
    }
    expect(config.tooling.typescript.manifest).toContain("packages/contract/src/**/*.ts");
    expect(config.tooling.typescript.manifest).not.toContain("packages/legacy/src/**/*.ts");
    expect(config.tooling.typescript.manifest).not.toContain("packages/orphan/src/**/*.ts");
  });

  it("removes generated projects and workspaces after a package is renamed or removed", () => {
    const root = createRoot();
    addPackage(root, "old");
    declarePackageOwner(root, "old");
    syncWorkspace(root);
    fs.rmSync(path.join(root, "packages/old"), { recursive: true });
    addPackage(root, "new");
    editConfig(root, (config) => {
      delete config.packages.old;
      delete config.workspaces.old;
      config.testingSystem.owners = config.testingSystem.owners.filter(({ owner }) => owner !== "package:old");
    });
    declarePackageOwner(root, "new");
    syncWorkspace(root);
    expect(loadConfig(root).tooling.tools.typecheck.projects).toEqual(["client/tsconfig.json", "packages/new/tsconfig.json"]);
    expect(JSON.parse(read(root, "knip.json")).workspaces).not.toHaveProperty("packages/old");
    fs.rmSync(path.join(root, "packages"), { recursive: true });
    syncWorkspace(root);
    // An authored repository-relative tooling path remains selected even when
    // its directory temporarily disappears.
    expect(loadConfig(root).tooling.paths.packages).toBe("packages");
    expect(loadConfig(root).tooling.typescript.manifest.some((pattern) => pattern.startsWith("packages/"))).toBe(true);
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("preserves policy, switches, comments, custom projects and extension files", () => {
    const root = createRoot();
    editConfig(root, (config) => {
      config.tooling.alias = "~";
      config.tooling.ignores.push("custom/**");
      config.tooling.rules["QUALITY-001"].options.maxLines = 500;
      config.tooling.rules["BOUNDARY-001"] = false;
      config.tooling.tools.typecheck.enabled = false;
      config.tooling.tools.eslint.maxOldSpaceSizeMb = 8192;
      config.tooling.tools.knip.project = "auto";
      config.tooling.typescript.projects.push("custom/tsconfig.json");
      config.tooling.tools.typecheck.projects.push("custom/tsconfig.json");
    });
    write(root, ".monoatlas/index.js", "// Custom extension\nexport default { name: 'custom' };\n");
    const before = loadConfig(root);
    const configSource = read(root, "config.yaml");
    write(root, ".monoatlas/config.yaml", `# Repository policy\n${configSource.replace('alias: "~"', 'alias: "~" # custom alias')}`);
    addPackage(root, "new");
    syncWorkspace(root);
    const after = loadConfig(root);
    for (const key of ["rules", "alias", "ignores"]) expect(after.tooling[key]).toEqual(before.tooling[key]);
    expect(after.tooling.tools.typecheck.enabled).toBe(false);
    expect(after.tooling.tools.eslint.maxOldSpaceSizeMb).toBe(8192);
    expect(after.tooling.tools.knip.project).toBe("auto");
    expect(after.tooling.typescript.projects).toContain("custom/tsconfig.json");
    expect(read(root, "config.yaml")).toContain("# Repository policy");
    expect(read(root, "config.yaml")).toContain("# custom alias");
    expect(read(root, "index.js")).toContain("name: 'custom'");
  });

  it("does not restore entries deliberately removed from generated lists", () => {
    const root = createRoot();
    addPackage(root, "excluded");
    declarePackageOwner(root, "excluded");
    syncWorkspace(root);
    editConfig(root, (config) => {
      config.tooling.tools.typecheck.projects = ["client/tsconfig.json"];
    });
    addPackage(root, "new");
    declarePackageOwner(root, "new");
    syncWorkspace(root);
    expect(loadConfig(root).tooling.tools.typecheck.projects).toEqual(["client/tsconfig.json", "packages/new/tsconfig.json"]);
  });

  it("preserves custom Knip scopes and entries while discovering new workspaces", () => {
    const root = createRoot();
    addPackage(root, "existing");
    syncWorkspace(root);
    const knip = JSON.parse(read(root, "knip.json"));
    knip.workspaces["packages/existing"].project = ["src/public/**/*.ts"];
    knip.workspaces["packages/existing"].entry.push("tests/custom.test.ts");
    knip.workspaces["."] = { entry: ["test/root.ts"], project: ["test/**/*.ts"] };
    knip.rules.files = "error";
    write(root, ".monoatlas/knip.json", knip);
    addPackage(root, "new");
    write(root, "packages/existing/tests/custom.test.ts", "export {};\n");
    syncWorkspace(root);
    const after = JSON.parse(read(root, "knip.json"));
    expect(after.workspaces["packages/existing"].project).toEqual(["src/public/**/*.ts"]);
    expect(after.workspaces["packages/existing"].entry).toContain("tests/custom.test.ts");
    expect(after.workspaces["."]).toEqual(knip.workspaces["."]);
    expect(after.rules).toEqual(knip.rules);
    expect(after.workspaces).toHaveProperty("packages/new");
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("reports and retains manual Knip configuration for a removed package until it is cleared", () => {
    const root = createRoot();
    addPackage(root, "retired");
    syncWorkspace(root);
    const knip = JSON.parse(read(root, "knip.json"));
    knip.workspaces["packages/retired"].project = ["src/public/**/*.ts"];
    knip.workspaces["packages/retired"].entry.push("src/manual-entry.ts");
    write(root, ".monoatlas/knip.json", knip);
    fs.rmSync(path.join(root, "packages/retired"), { recursive: true });

    const first = syncWorkspace(root);
    expect(JSON.parse(read(root, "knip.json")).workspaces["packages/retired"]).toMatchObject({
      project: ["src/public/**/*.ts"],
    });
    expect(JSON.parse(read(root, "knip.json")).workspaces["packages/retired"].entry)
      .toContain("src/manual-entry.ts");
    expect(first.preserved).toContainEqual({
      file: ".monoatlas/knip.json",
      field: "workspaces.packages/retired",
      workspace: "packages/retired",
      reason: "removed-workspace-config-preserved",
    });

    const repeated = syncWorkspace(root);
    expect(repeated.files).toEqual([]);
    expect(repeated.preserved).toContainEqual(expect.objectContaining({
      reason: "removed-workspace-config-preserved",
      workspace: "packages/retired",
    }));

    const updated = JSON.parse(read(root, "knip.json"));
    delete updated.workspaces["packages/retired"];
    write(root, ".monoatlas/knip.json", updated);
    const cleared = syncWorkspace(root);
    expect(cleared.preserved).not.toContainEqual(expect.objectContaining({
      reason: "removed-workspace-config-preserved",
    }));
  });

  it("adds entries for new package exports without turning all source files into entries", () => {
    const root = createRoot();
    addPackage(root, "library");
    syncWorkspace(root);
    write(root, "packages/library/src/other.ts", "export {};\n");
    write(root, "packages/library/src/private.ts", "export {};\n");
    write(root, "packages/library/package.json", {
      name: "@example/library", exports: { ".": "./src/index.ts", "./other": "./src/other.ts" },
    });
    syncWorkspace(root);
    expect(JSON.parse(read(root, "knip.json")).workspaces["packages/library"].entry)
      .toEqual(["src/index.ts", "src/other.ts"]);
  });

  it("honors ignored workspaces and repository scopes", () => {
    const root = createRoot();
    const knip = JSON.parse(read(root, "knip.json"));
    knip.ignoreWorkspaces = ["packages/ignored"];
    write(root, ".monoatlas/knip.json", knip);
    editConfig(root, (config) => { config.tooling.ignores.push("packages/hidden/**"); });
    addPackage(root, "ignored");
    addPackage(root, "hidden");
    addPackage(root, "visible");
    syncWorkspace(root);
    const after = JSON.parse(read(root, "knip.json"));
    expect(after.workspaces).not.toHaveProperty("packages/ignored");
    expect(after.workspaces).not.toHaveProperty("packages/hidden");
    expect(after.workspaces).toHaveProperty("packages/visible");
    expect(after.ignoreWorkspaces).toEqual(["packages/ignored"]);
  });

  it("includes a newly managed pnpm server in Knip and keeps authored ignores", () => {
    const root = createRoot();
    write(root, "package.json", { name: "game", private: true, packageManager: "pnpm@12.18.0" });
    write(root, "pnpm-workspace.yaml", "packages: [client, server, packages/*]\n");
    write(root, "server/package.json", { name: "game-server", main: "./src/index.ts" });
    write(root, "server/src/index.ts", "export {};\n");
    write(root, "server/tsconfig.json", { include: ["src"] });
    syncWorkspace(root);
    const knip = JSON.parse(read(root, "knip.json"));
    expect(knip.ignoreWorkspaces).toEqual(["server"]);
    knip.ignoreWorkspaces.push("packages/ignored");
    write(root, ".monoatlas/knip.json", knip);
    editConfig(root, (config) => {
      config.workspaces.server = { root: "server", manifest: "server/package.json" };
      config.applications.server = { workspaceId: "server", profile: { id: "node-server", version: 1 }, units: [],
        architecture: createServerArchitecture(), testing: null, scaffolding: null, rules: {} };
      declareTestingOwner(config, "application:server");
    });

    syncWorkspace(root);
    const after = JSON.parse(read(root, "knip.json"));
    expect(after.ignoreWorkspaces).toEqual(["packages/ignored"]);
    expect(after.workspaces.server.entry).toEqual(["src/index.ts"]);
    expect(loadConfig(root).tooling.tools.knip.project).toBe("auto");
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("preserves custom paths and discovers projects within those paths", () => {
    const root = createRoot();
    write(root, "libraries/custom/package.json", { name: "custom" });
    write(root, "libraries/custom/tsconfig.json", { include: ["src/**/*.ts"] });
    declarePackageOwner(root, "custom", "libraries/custom", "custom");
    write(root, "custom/source/main.ts", "export {};\n");
    write(root, "custom/tsconfig.json", { include: ["source/**/*.ts"] });
    editConfig(root, (config) => {
      config.tooling.paths.source = "custom/source";
      config.tooling.paths.packages = "libraries";
      config.tooling.paths.tsconfig = "custom/tsconfig.json";
      config.tooling.typescript.lintProject = null;
    });
    addPackage(root, "new");
    syncWorkspace(root);
    const config = loadConfig(root);
    expect(config.tooling.paths.source).toBe("custom/source");
    expect(config.tooling.paths.packages).toBe("libraries");
    expect(config.tooling.paths.tsconfig).toBe("custom/tsconfig.json");
    expect(config.tooling.typescript.lintProject).toBeNull();
    expect(config.tooling.typescript.projects).toContain("libraries/custom/tsconfig.json");
    expect(config.tooling.typescript.projects).toContain("custom/tsconfig.json");
    expect(config.tooling.typescript.projects).not.toContain("packages/new/tsconfig.json");
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("adds and removes test roots while preserving chosen ownership", () => {
    const root = createRoot();
    write(root, "tests/unit/example.test.ts", "export {};\n");
    syncWorkspace(root);
    editConfig(root, (config) => { config.tooling.testing.roots[0].ownership = "external"; });
    write(root, "client/e2e/example.spec.ts", "export {};\n");
    syncWorkspace(root);
    expect(loadConfig(root).tooling.testing.roots).toEqual([
      { path: "tests", ownership: "external" }, { path: "client/e2e", ownership: "external" },
    ]);
    fs.rmSync(path.join(root, "client/e2e"), { recursive: true });
    syncWorkspace(root);
    expect(loadConfig(root).tooling.testing.roots).toEqual([{ path: "tests", ownership: "external" }]);
  });

  it("updates standalone fallback scope while preserving JSONC comments and compiler choices", () => {
    const root = createRoot({ fallback: true });
    write(root, ".monoatlas/tsconfig.json", read(root, "tsconfig.json").replace('"strict": true,', '"strict": false, // custom compiler setting'));
    addPackage(root, "new");
    syncWorkspace(root);
    const source = read(root, "tsconfig.json");
    const parsed = ts.parseConfigFileTextToJson("tsconfig.json", source);
    expect(parsed.error).toBeUndefined();
    expect(parsed.config.include).toContain("../packages/**/*.ts");
    expect(parsed.config.compilerOptions.strict).toBe(false);
    expect(source).toContain("// custom compiler setting");
    expect(source).toContain("// This project is intentionally standalone");
    expect(loadConfig(root).tooling.tools.typecheck.enabled).toBe(false);
  });

  it("adopts a real frontend project after fallback initialization without enabling tools", () => {
    const root = createRoot({ fallback: true });
    write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
    syncWorkspace(root);
    const config = loadConfig(root);
    expect(config.tooling.paths.tsconfig).toBe("client/tsconfig.json");
    expect(config.tooling.typescript.lintProject).toBe(".monoatlas/tsconfig.eslint.json");
    expect(config.tooling.tools.typecheck.projects).toEqual(["client/tsconfig.json"]);
    expect(config.tooling.tools.typecheck.enabled).toBe(false);
    expect(fs.existsSync(path.join(root, ".monoatlas/tsconfig.eslint.json"))).toBe(true);
  });

  it("does not plan a fallback project when an explicit root tsconfig covers a custom source", () => {
    const root = createRoot({ fallback: true });
    write(root, "src/web/main.tsx", "export {};\n");
    write(root, "tsconfig.json", { include: ["src/web/**/*.tsx"] });
    fs.rmSync(path.join(root, ".monoatlas/tsconfig.json"));
    editConfig(root, (config) => {
      config.tooling.paths.source = "src/web";
      config.tooling.paths.tsconfig = "tsconfig.json";
    });

    const sync = syncWorkspace(root, { dryRun: true });

    expect(sync.files).not.toContain(".monoatlas/tsconfig.json");
    expect(sync.changes).not.toContainEqual(
      expect.objectContaining({ file: ".monoatlas/tsconfig.json", action: "create" }),
    );
    expect(loadConfig(root).tooling.paths.tsconfig).toBe("tsconfig.json");
  });

  it("reconciles without a saved baseline and preserves custom Knip and primary settings", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    editConfig(root, (config) => {
      config.tooling.tools.knip.project = "auto";
      config.tooling.tools.typecheck.projects.push("custom/tsconfig.json");
    });
    const knip = JSON.parse(read(root, "knip.json"));
    knip.workspaces.client.project = ["src/**/*.tsx"];
    write(root, ".monoatlas/knip.json", knip);
    addPackage(root, "new");
    declarePackageOwner(root, "new");
    expect(syncWorkspace(root).baselineMissing).toBe(true);
    expect(loadConfig(root).tooling.tools.typecheck.projects).toEqual([
      "client/tsconfig.json", "custom/tsconfig.json", "packages/new/tsconfig.json",
    ]);
    expect(loadConfig(root).tooling.tools.knip.project).toBe("auto");
    expect(JSON.parse(read(root, "knip.json")).workspaces.client.project).toEqual(["src/**/*.tsx"]);
    expect(syncWorkspace(root)).toMatchObject({ files: [], baselineMissing: false });
  });

  it("fills missing properties in a legacy JSONC project with valid syntax", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    write(root, ".monoatlas/tsconfig.eslint.json", '{\n  // Custom compiler options\n  "compilerOptions": { "strict": false } /* Keep comment */,\n}\n');
    syncWorkspace(root);
    const source = read(root, "tsconfig.eslint.json");
    const result = ts.parseConfigFileTextToJson("tsconfig.eslint.json", source);
    expect(result.error).toBeUndefined();
    expect(result.config.extends).toBe("../client/tsconfig.json");
    expect(result.config.include).toContain("../client/src/**/*.tsx");
    expect(result.config.compilerOptions.strict).toBe(false);
    expect(source).toContain("/* Keep comment */");
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("fills multiple missing fields in an empty legacy project", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    write(root, ".monoatlas/tsconfig.eslint.json", "{}");
    syncWorkspace(root);
    const result = ts.parseConfigFileTextToJson("tsconfig.eslint.json", read(root, "tsconfig.eslint.json"));
    expect(result.error).toBeUndefined();
    expect(result.config.extends).toBe("../client/tsconfig.json");
    expect(result.config.include).toContain("../client/src/**/*.tsx");
  });

  it("keeps a legacy fallback selection when no history identifies it as generated", () => {
    const root = createRoot({ fallback: true });
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
    syncWorkspace(root);
    const config = loadConfig(root);
    expect(config.tooling.paths.tsconfig).toBe(".monoatlas/tsconfig.json");
    expect(config.tooling.typescript.lintProject).toBe(".monoatlas/tsconfig.json");
    expect(config.tooling.tools.typecheck.projects).toContain("client/tsconfig.json");
    expect(config.tooling.tools.typecheck.enabled).toBe(false);
  });

  it("does not replace a single explicitly selected typecheck project with discovered projects", () => {
    const root = createRoot();
    editConfig(root, (config) => {
      config.tooling.tools.typecheck.projects = ["custom/tsconfig.json"];
    });
    addPackage(root, "new");
    syncWorkspace(root);
    expect(loadConfig(root).tooling.tools.typecheck.projects).toEqual(["custom/tsconfig.json"]);
  });

  it("dry-run leaves contents, timestamps, manifests and discovery history unchanged", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    addPackage(root, "new");
    const before = snapshot(root);
    const manifest = fs.readFileSync(path.join(root, "client/package.json"), "utf8");
    expect(syncWorkspace(root, { dryRun: true }).changes.length).toBeGreaterThan(0);
    expect(snapshot(root)).toEqual(before);
    expect(fs.readFileSync(path.join(root, "client/package.json"), "utf8")).toBe(manifest);
  });

  it("fails before writing any files when a managed file or discovery state is invalid", () => {
    const root = createRoot();
    addPackage(root, "new");
    write(root, ".monoatlas/knip.json", "{ broken");
    const before = snapshot(root);
    expect(() => syncWorkspace(root)).toThrow(/knip.json/);
    expect(snapshot(root)).toEqual(before);
    write(root, ".monoatlas/sync-state.json", { version: 999, files: {} });
    expect(() => syncWorkspace(root)).toThrow(/Invalid sync-state.json/);
  });

  it("rejects linked managed files and directory ancestors without changing their targets", () => {
    const targetRoot = createRoot();
    const outsideConfig = path.join(targetRoot, "external-config.yaml");
    const configPath = path.join(targetRoot, ".monoatlas/config.yaml");
    const configSource = fs.readFileSync(configPath, "utf8");
    fs.writeFileSync(outsideConfig, configSource);
    fs.unlinkSync(configPath);
    fs.symlinkSync(outsideConfig, configPath);
    expect(() => syncWorkspace(targetRoot)).toThrow(/symbolic link/);
    expect(fs.readFileSync(outsideConfig, "utf8")).toBe(configSource);

    fs.unlinkSync(configPath);
    fs.writeFileSync(configPath, configSource);
    const atlasDirectory = path.join(targetRoot, ".monoatlas");
    const realAtlasDirectory = path.join(targetRoot, ".monoatlas-real");
    fs.renameSync(atlasDirectory, realAtlasDirectory);
    fs.symlinkSync(realAtlasDirectory, atlasDirectory);
    expect(() => syncWorkspace(targetRoot)).toThrow(/symbolic link/);
    expect(fs.readFileSync(path.join(realAtlasDirectory, "config.yaml"), "utf8")).toBe(configSource);
  });

  it("rolls back earlier file replacements when a later replacement fails", () => {
    const root = createRoot();
    addPackage(root, "new");
    const before = snapshot(root);
    const originalRename = fs.renameSync;
    let renames = 0;
    vi.spyOn(fs, "renameSync").mockImplementation((...args) => {
      renames += 1;
      if (renames === 2) throw new Error("simulated later replacement failure");
      return originalRename(...args);
    });

    expect(() => syncWorkspace(root)).toThrow(/all changes were rolled back/);
    expect(renames).toBeGreaterThan(2);
    expect(snapshot(root)).toEqual(before);
    expect(fs.readdirSync(path.join(root, ".monoatlas")).sort())
      .toEqual(Object.keys(before).sort());
  });

  it("requires initialization even in dry-run without creating files", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-sync-empty-"));
    roots.push(root);
    expect(() => syncWorkspace(root, { dryRun: true })).toThrow(/matlas init/);
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
