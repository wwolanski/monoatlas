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
import { stringify } from "yaml";

import { authorRepositoryConfiguration, hasAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { repositoryConfigurationCatalog } from "#src/features/architecture/domain/repository-configuration.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import type { AuthoredRepositoryConfig, RepositoryModelConfig, TestingSystemDeclaration } from "#src/features/architecture/index.js";
import { inspectConfigurationLayout, loadConfig, loadConfigurationFiles } from "#src/features/configuration/composition/operations/node.js";
import type { ResolvedRepositoryConfig } from "#src/features/configuration/domain/resolve-config.types.js";
import { ensureCustomRulesScaffold, getScaffoldFiles } from "#src/features/seed/composition/operations/scaffold.js";
import { syncWorkspace } from "#src/features/seed/composition/operations/sync-workspace.js";
import { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
import { createServerSeedDesign } from "#src/features/seed/composition/server-seed.js";
import { prepareWorkspaceSync } from "#src/features/seed/infrastructure/workspace/sync-workspace.js";
import { writeVersion3ChangeFixture } from "#tests/support/change-plan-config.js";

const roots: string[] = [];

type ToolingFixture = {
  alias: string;
  ignores: string[];
  paths: Record<string, string | null>;
  typescript: { projects: string[]; manifest: string[]; lintProject: string | null; [key: string]: unknown };
  rules: Record<string, { options: Record<string, unknown>; [key: string]: unknown } | boolean>;
  testing: { roots: { path: string; ownership: string }[]; [key: string]: unknown };
  tools: {
    typecheck: { enabled: boolean; projects: string[]; [key: string]: unknown };
    eslint: { maxOldSpaceSizeMb?: number; [key: string]: unknown };
    knip: { project: string; [key: string]: unknown };
    [key: string]: { [key: string]: unknown };
  };
  [key: string]: unknown;
};
type Mutable<T> = T extends readonly (infer Entry)[] ? Mutable<Entry>[]
  : T extends object ? { -readonly [Key in keyof T]: Mutable<T[Key]> } : T;
type RepositoryConfigFixture = Omit<Mutable<RepositoryModelConfig>, "tooling"> & { tooling: ToolingFixture };
type AuthoredConfigFixture = Omit<Mutable<AuthoredRepositoryConfig>, "tooling"> & { tooling: ToolingFixture };
type LoadedConfigFixture = ResolvedRepositoryConfig & { tooling: ToolingFixture };
interface KnipWorkspaceFixture { entry?: string[]; project: string[]; [key: string]: unknown }
interface KnipConfigFixture {
  ignoreWorkspaces?: string[];
  workspaces: Record<string, KnipWorkspaceFixture>;
  rules: Record<string, unknown>;
  [key: string]: unknown;
}
interface SyncStateFixture {
  files: Record<string, { tooling: { paths: Record<string, unknown> }; [key: string]: unknown }>;
  [key: string]: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === "string");
}

function isToolingFixture(value: unknown): value is ToolingFixture {
  if (!isRecord(value) || typeof value.alias !== "string" || !isStringArray(value.ignores) || !isRecord(value.paths) ||
      !Object.values(value.paths).every((entry) => typeof entry === "string" || entry === null) ||
      !isRecord(value.typescript) || !isStringArray(value.typescript.projects) || !isStringArray(value.typescript.manifest) ||
      !(typeof value.typescript.lintProject === "string" || value.typescript.lintProject === null) ||
      !isRecord(value.rules) || !Object.values(value.rules).every((entry) => typeof entry === "boolean" ||
        isRecord(entry) && isRecord(entry.options)) || !isRecord(value.testing) || !Array.isArray(value.testing.roots) ||
      !value.testing.roots.every((entry: unknown) => isRecord(entry) && typeof entry.path === "string" && typeof entry.ownership === "string") ||
      !isRecord(value.tools)) return false;
  const typecheck = value.tools.typecheck;
  const eslint = value.tools.eslint;
  const knip = value.tools.knip;
  return isRecord(typecheck) && typeof typecheck.enabled === "boolean" && isStringArray(typecheck.projects) &&
    isRecord(eslint) && (eslint.maxOldSpaceSizeMb === undefined || typeof eslint.maxOldSpaceSizeMb === "number") &&
    isRecord(knip) && typeof knip.project === "string" && Object.values(value.tools).every(isRecord);
}

function mutableClone<T>(value: T): Mutable<T> {
  return structuredClone(value) as Mutable<T>;
}

function readAuthoredConfig(root: string): AuthoredConfigFixture {
  const loaded = loadConfigurationFiles(root);
  const parsed = hasAuthoredArchitecture(loaded.authored)
    ? loaded.authored : authorRepositoryConfiguration(readRepositoryConfiguration(loaded.parsed));
  if (!hasAuthoredArchitecture(parsed)) throw new TypeError("Repository configuration is missing owner-authored architecture.");
  readRepositoryConfiguration(parsed);
  if (!isToolingFixture(parsed.tooling)) throw new TypeError("Repository tooling does not match the test fixture contract.");
  const tooling: ToolingFixture = mutableClone(parsed.tooling);
  const mutable = mutableClone(parsed);
  return { ...mutable, tooling };
}

function isKnipConfig(value: unknown): value is KnipConfigFixture {
  return isRecord(value) && (value.ignoreWorkspaces === undefined || isStringArray(value.ignoreWorkspaces)) && isRecord(value.workspaces) &&
    Object.values(value.workspaces).every((workspace) => isRecord(workspace) &&
      (workspace.entry === undefined || isStringArray(workspace.entry)) && isStringArray(workspace.project)) &&
    isRecord(value.rules);
}

function readKnip(root: string): KnipConfigFixture {
  const parsed: unknown = JSON.parse(read(root, "knip.json")) as unknown;
  if (!isKnipConfig(parsed)) throw new TypeError("Knip configuration is missing required workspace scopes.");
  return parsed;
}

function isSyncState(value: unknown): value is SyncStateFixture {
  if (!isRecord(value) || !isRecord(value.files)) return false;
  const configState = value.files["config.yaml"];
  return isRecord(configState) && isRecord(configState.tooling) && isRecord(configState.tooling.paths);
}

interface TypeScriptJsonConfig {
  extends?: string;
  include: string[];
  compilerOptions: Record<string, unknown>;
}

function parseTypeScriptJson(file: string, source: string): { error: ts.Diagnostic | undefined; config: TypeScriptJsonConfig } {
  const parsed = ts.parseConfigFileTextToJson(file, source);
  if (parsed.error) return { error: parsed.error, config: { include: [], compilerOptions: {} } };
  const config: unknown = parsed.config;
  if (!isRecord(config) || (config.include !== undefined && !isStringArray(config.include)) ||
      (config.compilerOptions !== undefined && !isRecord(config.compilerOptions)) ||
      (config.extends !== undefined && typeof config.extends !== "string")) {
    throw new TypeError(`TypeScript configuration ${file} has an invalid JSON shape.`);
  }
  return { error: undefined, config: { include: isStringArray(config.include) ? config.include : [],
    compilerOptions: isRecord(config.compilerOptions) ? config.compilerOptions : {},
    ...(typeof config.extends === "string" ? { extends: config.extends } : {}) } };
}

function loadTestConfig(root: string): LoadedConfigFixture {
  const config = loadConfig(root);
  const tooling = config.tooling;
  if (!isToolingFixture(tooling)) throw new TypeError("Loaded repository tooling does not match the test fixture contract.");
  return { ...config, tooling };
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function write(root: string, file: string, contents: string | object): void {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof contents === "string" ? contents : JSON.stringify(contents, null, 2));
}

function read(root: string, file: string): string {
  return fs.readFileSync(path.join(root, ".monoatlas", file), "utf8");
}

function editConfig(root: string, edit: (config: RepositoryConfigFixture) => void): void {
  const resolved = mutableClone(readRepositoryConfiguration(loadConfigurationFiles(root).parsed));
  if (!isToolingFixture(resolved.tooling)) throw new TypeError("Repository tooling does not match the test fixture contract.");
  const config: RepositoryConfigFixture = { ...resolved, tooling: resolved.tooling };
  edit(config);
  write(root, ".monoatlas/config.yaml", stringify(authorRepositoryConfiguration(config)));
}

function createRoot({ fallback = false }: { fallback?: boolean } = {}): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-sync-"));
  roots.push(root);
  write(root, "package.json", { private: true, workspaces: ["client", "packages/*"] });
  write(root, "client/package.json", { name: "client", dependencies: { react: "*" } });
  write(root, "client/src/main.tsx", "export {};\n");
  write(root, "client/index.html", '<script type="module" src="/src/main.tsx"></script>');
  if (!fallback) write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
  ensureCustomRulesScaffold(root);
  writeVersion3ChangeFixture(root, "inline");
  return root;
}

function addPackage(root: string, name: string): void {
  write(root, `packages/${name}/package.json`, { name: `@example/${name}`, exports: { ".": "./src/index.ts" } });
  write(root, `packages/${name}/src/index.ts`, "export {};\n");
  write(root, `packages/${name}/tsconfig.json`, { include: ["src/**/*.ts"] });
}

function declareTestingOwner(config: RepositoryConfigFixture, owner: TestingSystemDeclaration["owners"][number]["owner"]): void {
  if (!config.testingSystem) throw new Error("The sync fixture requires its initialized testingSystem declaration.");
  if (config.testingSystem.owners.some((entry) => entry.owner === owner)) return;
  config.testingSystem.owners.push({ owner, sourceRoots: ["src"], testRoot: "tests", management: "unmanaged",
    reason: "This fixture exercises workspace metadata and typecheck discovery only; it does not declare a test suite." });
}

function declarePackageOwner(root: string, name: string, packageRoot = `packages/${name}`, packageName = `@example/${name}`): void {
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
      },
    };
    declareTestingOwner(config, `package:${name}`);
  });
}

function setPriorToolingPaths(root: string, paths: Record<string, unknown>): void {
  const statePath = path.join(root, ".monoatlas/sync-state.json");
  const parsed: unknown = JSON.parse(fs.readFileSync(statePath, "utf8")) as unknown;
  if (!isSyncState(parsed)) throw new TypeError("Sync state has no configurable tooling paths.");
  const state = parsed;
  state.files["config.yaml"].tooling.paths = paths;
  write(root, ".monoatlas/sync-state.json", state);
}

function snapshot(root: string): Record<string, { source: string; mtime: number; mode: number }> {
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
    const tooling = readAuthoredConfig(root).tooling;
    write(root, ".monoatlas/config/tooling.yaml", stringify({ ...tooling, respectGitignore: false }));
    const index = read(root, "config.yaml");
    const before = readAuthoredConfig(root);
    expect(before.tooling.respectGitignore).toBe(false);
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

    const after = readAuthoredConfig(root);
    expect(loadConfigurationFiles(root).authored).toMatchObject({ architectureVersion: 4 });
    expect(read(root, "config.yaml")).toBe(index);
    expect(after.applications).toEqual(before.applications);
    expect(after.tooling.paths).toEqual(before.tooling.paths);
    expect(after.tooling.respectGitignore).toBe(false);
    expect(loadTestConfig(root).model.applications[0].paths).toMatchObject({
      source: "apps/storefront/src",
      tests: "apps/storefront/tests",
    });
  });

  it.each(["storefront", "api"])("repairs an older v4 layout in %s without rewriting authored choices", (id) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-sync-config-layout-"));
    roots.push(root);
    const server = id === "api";
    seedWorkspace(root, server ? { design: createServerSeedDesign({ units: ["orders"] }) } :
      { featureName: "orders", applications: { storefront: { kind: "react-client", root: "apps/storefront" } } });
    syncWorkspace(root);
    const entrypoint = ".monoatlas/config.yaml";
    const ownerFile = `.monoatlas/config/applications/${id}.yaml`;
    const documents = loadConfigurationFiles(root).files;
    const defaults = documents.get(entrypoint)!.document;
    defaults.deleteIn(["defaults", "package", "featureDefaults"]);
    write(root, entrypoint, defaults.toString());
    const owner = documents.get(ownerFile)!.document;
    const template = ["architecture", server ? "moduleDefaults" : "featureDefaults"];
    if (server) owner.setIn([...template, "decisions", "portable"], null);
    const authoredTemplate = owner.getIn(template, true) ?? owner.createNode({});
    owner.deleteIn(template);
    owner.setIn(template, authoredTemplate);
    const original = owner.toString();
    write(root, ownerFile, original);

    const before = loadConfigurationFiles(root).parsed;
    const preview = syncWorkspace(root, { dryRun: true });
    expect(preview.changes.filter(({ action }) => action === "format").map(({ file }) => file).sort()).toEqual([entrypoint, ownerFile].sort());
    expect(fs.readFileSync(path.join(root, ownerFile), "utf8")).toBe(original);
    expect(syncWorkspace(root).files.sort()).toEqual([entrypoint, ownerFile].sort());
    expect(inspectConfigurationLayout(root).ok).toBe(true);
    const after = loadConfigurationFiles(root);
    expect(after.parsed).toEqual(before);
    expect(after.files.get(ownerFile)?.document.hasIn(template)).toBe(true);
    expect(after.files.get(ownerFile)?.document.getIn([...template, "decisions", "portable"])).toBeUndefined();
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("reuses one live selection for layout and scaffold generation", () => {
    const root = createRoot();
    editConfig(root, (config) => { config.tooling.respectGitignore = false; });
    const selections: { status: string }[] = [];

    prepareWorkspaceSync(root, (repositoryRoot, layout, selection) => {
      if (selection) selections.push(selection);
      return getScaffoldFiles(repositoryRoot, layout, selection);
    });

    expect(selections).toHaveLength(2);
    expect(selections[0]).toBe(selections[1]);
    expect(selections[0].status).toBe("disabled");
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
        },
      };
      declareTestingOwner(config, "package:contract");
    });

    const { tooling, ...config } = readAuthoredConfig(root);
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

    expect(loadTestConfig(root).tooling.paths.packages).toBe("packages");
    expect(loadTestConfig(root).tooling.tools.typecheck.projects).toContain("packages/contract/tsconfig.json");
    expect(read(root, "config.yaml")).toBe(entrypointBefore);
    expect(read(root, "config/tooling.yaml")).not.toBe(toolingBefore);
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("adds new packages to paths, both TS project lists, typed ESLint and Knip", () => {
    const root = createRoot();
    addPackage(root, "contract");
    declarePackageOwner(root, "contract");
    const sync = syncWorkspace(root);
    const config = loadTestConfig(root);
    expect(config.tooling.paths.packages).toBe("packages");
    expect(config.tooling.typescript.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.tools.typecheck.projects).toContain("packages/contract/tsconfig.json");
    expect(config.tooling.typescript.manifest).toContain("packages/**/*.mts");
    expect(readKnip(root).workspaces["packages/contract"].entry).toEqual(["src/index.ts"]);
    expect(parseTypeScriptJson("lint.json", read(root, "tsconfig.eslint.json")).config.include)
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
    const before = loadTestConfig(root).model;

    syncWorkspace(root);

    const config = loadTestConfig(root);
    for (const key of ["workspaces", "applications", "packages", "unmanaged"] as const) {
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

    const config = loadTestConfig(root);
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
      config.testingSystem!.owners = config.testingSystem!.owners.filter(({ owner }) => owner !== "package:old");
    });
    declarePackageOwner(root, "new");
    syncWorkspace(root);
    expect(loadTestConfig(root).tooling.tools.typecheck.projects).toEqual(["client/tsconfig.json", "packages/new/tsconfig.json"]);
    expect(readKnip(root).workspaces).not.toHaveProperty("packages/old");
    fs.rmSync(path.join(root, "packages"), { recursive: true });
    syncWorkspace(root);
    // An authored repository-relative tooling path remains selected even when
    // its directory temporarily disappears.
    expect(loadTestConfig(root).tooling.paths.packages).toBe("packages");
    expect(loadTestConfig(root).tooling.typescript.manifest.some((pattern: string) => pattern.startsWith("packages/"))).toBe(true);
    expect(syncWorkspace(root).files).toEqual([]);
  });

  it("preserves policy, switches, comments, custom projects and extension files", () => {
    const root = createRoot();
    editConfig(root, (config) => {
      config.tooling.alias = "~";
      config.tooling.ignores.push("custom/**");
      const qualityControl = config.tooling.rules["QUALITY-001"];
      if (!qualityControl || typeof qualityControl === "boolean") throw new Error("The sync fixture requires a configurable quality rule.");
      qualityControl.options.maxLines = 500;
      config.tooling.rules["BOUNDARY-001"] = false;
      config.tooling.tools.typecheck.enabled = false;
      config.tooling.tools.eslint.maxOldSpaceSizeMb = 8192;
      config.tooling.tools.knip.project = "auto";
      config.tooling.typescript.projects.push("custom/tsconfig.json");
      config.tooling.tools.typecheck.projects.push("custom/tsconfig.json");
    });
    write(root, ".monoatlas/index.js", "// Custom extension\nexport default { name: 'custom' };\n");
    const before = loadTestConfig(root);
    const configSource = read(root, "config.yaml");
    write(root, ".monoatlas/config.yaml", `# Repository policy\n${configSource.replace('alias: "~"', 'alias: "~" # custom alias')}`);
    addPackage(root, "new");
    syncWorkspace(root);
    const after = loadTestConfig(root);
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
    expect(loadTestConfig(root).tooling.tools.typecheck.projects).toEqual(["client/tsconfig.json", "packages/new/tsconfig.json"]);
  });

  it("preserves custom Knip scopes and entries while discovering new workspaces", () => {
    const root = createRoot();
    addPackage(root, "existing");
    syncWorkspace(root);
    const knip = readKnip(root);
    const existingWorkspace = knip.workspaces["packages/existing"];
    if (!existingWorkspace?.entry) throw new Error("Expected generated package entrypoints in Knip configuration.");
    existingWorkspace.project = ["src/public/**/*.ts"];
    existingWorkspace.entry.push("tests/custom.test.ts");
    knip.workspaces["."] = { entry: ["test/root.ts"], project: ["test/**/*.ts"] };
    knip.rules.files = "error";
    write(root, ".monoatlas/knip.json", knip);
    addPackage(root, "new");
    write(root, "packages/existing/tests/custom.test.ts", "export {};\n");
    syncWorkspace(root);
    const after = readKnip(root);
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
    const knip = readKnip(root);
    const retiredWorkspace = knip.workspaces["packages/retired"];
    if (!retiredWorkspace?.entry) throw new Error("Expected generated package entrypoints in Knip configuration.");
    retiredWorkspace.project = ["src/public/**/*.ts"];
    retiredWorkspace.entry.push("src/manual-entry.ts");
    write(root, ".monoatlas/knip.json", knip);
    fs.rmSync(path.join(root, "packages/retired"), { recursive: true });

    const first = syncWorkspace(root);
    expect(readKnip(root).workspaces["packages/retired"]).toMatchObject({
      project: ["src/public/**/*.ts"],
    });
    expect(readKnip(root).workspaces["packages/retired"].entry)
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

    const updated = readKnip(root);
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
    expect(readKnip(root).workspaces["packages/library"].entry)
      .toEqual(["src/index.ts", "src/other.ts"]);
  });

  it("honors ignored workspaces and repository scopes", () => {
    const root = createRoot();
    const knip = readKnip(root);
    knip.ignoreWorkspaces = ["packages/ignored"];
    write(root, ".monoatlas/knip.json", knip);
    editConfig(root, (config) => { config.tooling.ignores.push("packages/hidden/**"); });
    addPackage(root, "ignored");
    addPackage(root, "hidden");
    addPackage(root, "visible");
    syncWorkspace(root);
    const after = readKnip(root);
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
    const knip = readKnip(root);
    expect(knip.ignoreWorkspaces).toEqual(["server"]);
    if (!knip.ignoreWorkspaces) throw new Error("Expected generated unmanaged workspace ignores in Knip configuration.");
    knip.ignoreWorkspaces.push("packages/ignored");
    write(root, ".monoatlas/knip.json", knip);
    editConfig(root, (config) => {
      config.workspaces.server = { root: "server", manifest: "server/package.json" };
      config.applications.server = { workspaceId: "server", profile: { id: "node-server", version: 1 }, units: [],
        architecture: mutableClone(createServerArchitecture()), testing: null, scaffolding: null, rules: {} };
      declareTestingOwner(config, "application:server");
    });

    syncWorkspace(root);
    const after = readKnip(root);
    expect(after.ignoreWorkspaces).toEqual(["packages/ignored"]);
    expect(after.workspaces.server.entry).toEqual(["src/index.ts"]);
    expect(loadTestConfig(root).tooling.tools.knip.project).toBe("auto");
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
    const config = loadTestConfig(root);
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
    expect(loadTestConfig(root).tooling.testing.roots).toEqual([
      { path: "tests", ownership: "external" }, { path: "client/e2e", ownership: "external" },
    ]);
    fs.rmSync(path.join(root, "client/e2e"), { recursive: true });
    syncWorkspace(root);
    expect(loadTestConfig(root).tooling.testing.roots).toEqual([{ path: "tests", ownership: "external" }]);
  });

  it("updates standalone fallback scope while preserving JSONC comments and compiler choices", () => {
    const root = createRoot({ fallback: true });
    write(root, ".monoatlas/tsconfig.json", read(root, "tsconfig.json").replace('"strict": true,', '"strict": false, // custom compiler setting'));
    addPackage(root, "new");
    syncWorkspace(root);
    const source = read(root, "tsconfig.json");
    const parsed = parseTypeScriptJson("tsconfig.json", source);
    expect(parsed.error).toBeUndefined();
    expect(parsed.config.include).toContain("../packages/**/*.ts");
    expect(parsed.config.compilerOptions.strict).toBe(false);
    expect(source).toContain("// custom compiler setting");
    expect(source).toContain("// This project is intentionally standalone");
    expect(loadTestConfig(root).tooling.tools.typecheck.enabled).toBe(false);
  });

  it("adopts a real frontend project after fallback initialization without enabling tools", () => {
    const root = createRoot({ fallback: true });
    write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
    syncWorkspace(root);
    const config = loadTestConfig(root);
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
    expect(loadTestConfig(root).tooling.paths.tsconfig).toBe("tsconfig.json");
  });

  it("reconciles without a saved baseline and preserves custom Knip and primary settings", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    editConfig(root, (config) => {
      config.tooling.tools.knip.project = "auto";
      config.tooling.tools.typecheck.projects.push("custom/tsconfig.json");
    });
    const knip = readKnip(root);
    knip.workspaces.client.project = ["src/**/*.tsx"];
    write(root, ".monoatlas/knip.json", knip);
    addPackage(root, "new");
    declarePackageOwner(root, "new");
    expect(syncWorkspace(root).baselineMissing).toBe(true);
    expect(loadTestConfig(root).tooling.tools.typecheck.projects).toEqual([
      "client/tsconfig.json", "custom/tsconfig.json", "packages/new/tsconfig.json",
    ]);
    expect(loadTestConfig(root).tooling.tools.knip.project).toBe("auto");
    expect(readKnip(root).workspaces.client.project).toEqual(["src/**/*.tsx"]);
    expect(syncWorkspace(root)).toMatchObject({ files: [], baselineMissing: false });
  });

  it("fills missing properties in a legacy JSONC project with valid syntax", () => {
    const root = createRoot();
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    write(root, ".monoatlas/tsconfig.eslint.json", '{\n  // Custom compiler options\n  "compilerOptions": { "strict": false } /* Keep comment */,\n}\n');
    syncWorkspace(root);
    const source = read(root, "tsconfig.eslint.json");
    const result = parseTypeScriptJson("tsconfig.eslint.json", source);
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
    const result = parseTypeScriptJson("tsconfig.eslint.json", read(root, "tsconfig.eslint.json"));
    expect(result.error).toBeUndefined();
    expect(result.config.extends).toBe("../client/tsconfig.json");
    expect(result.config.include).toContain("../client/src/**/*.tsx");
  });

  it("keeps a legacy fallback selection when no history identifies it as generated", () => {
    const root = createRoot({ fallback: true });
    fs.unlinkSync(path.join(root, ".monoatlas/sync-state.json"));
    write(root, "client/tsconfig.json", { include: ["src/**/*.tsx"] });
    syncWorkspace(root);
    const config = loadTestConfig(root);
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
    expect(loadTestConfig(root).tooling.tools.typecheck.projects).toEqual(["custom/tsconfig.json"]);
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
