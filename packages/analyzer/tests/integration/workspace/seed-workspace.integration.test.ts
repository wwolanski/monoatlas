/*
 * @scenario-id monoatlas-analyzer-workspace-seed-workspace
 * @targets package:analyzer
 * @scenario previews the complete deterministic projection and its source file contents without writing
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: previews the complete deterministic projection and its source file contents without writing
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { ensureCustomRulesScaffold } from "#src/features/seed/composition/operations/scaffold.js";
import { syncWorkspace } from "#src/features/seed/composition/operations/sync-workspace.js";
import { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
import { seedJson, seedObject, seedConfiguration, seedConfigurationOnDisk } from "#tests/support/seed-json.js";
import { readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { planRepositoryChange } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-"));
  roots.push(root);
  return root;
}

const projectedConfig = (root: string) => readRepositoryConfiguration(seedConfigurationOnDisk(root));

interface SeedWrite {
  filename: string;
  write: (limit?: number) => number;
}

function interceptSeedWrites(onWrite: (operation: SeedWrite) => number) {
  const filenames = new Map<number, string>();
  const open = fs.openSync;
  const write = fs.writeSync;
  const openSpy = vi.spyOn(fs, "openSync").mockImplementation((filename, flags, ...args) => {
    const descriptor = open(filename, flags, ...args);
    if (typeof filename === "string" && typeof flags === "number" && (flags & fs.constants.O_CREAT) !== 0) {
      filenames.set(descriptor, path.resolve(filename));
    }
    return descriptor;
  });
  const writeSpy = vi.spyOn(fs, "writeSync").mockImplementation((descriptor: number, contents: string | NodeJS.ArrayBufferView,
    offset?: number | null, length?: number | BufferEncoding | null, position?: number | null) => {
    if (typeof contents === "string") {
      if (typeof length === "number") throw new TypeError("Expected a text encoding.");
      return write(descriptor, contents, offset, length);
    }
    if (typeof length === "string") throw new TypeError("Expected a byte count.");
    const filename = filenames.get(descriptor);
    if (!filename) return write(descriptor, contents, offset, length, position);
    return onWrite({ filename, write: (limit) => write(descriptor, contents, offset,
      limit === undefined ? length : Math.min(limit, length ?? contents.byteLength), position) });
  });
  return () => {
    writeSpy.mockRestore();
    openSpy.mockRestore();
  };
}

describe("seedWorkspace", () => {
  it("previews a minimal deterministic projection and its source file contents without writing", () => {
    const root = createRoot();

    const first = seedWorkspace(root, { dryRun: true });
    const second = seedWorkspace(root, { dryRun: true });

    expect(first).toEqual(second);
    expect(first.design.apiVersion).toBe("monoatlas.seed-design/v2");
    if (first.design.apiVersion !== "monoatlas.seed-design/v2") throw new Error("Expected a v2 seed design.");
    expect(first.design.selection.starters).toBe(false);
    expect(first.design).toHaveProperty("architecture.features.example");
    expect(first.design).not.toHaveProperty("architecture.units");
    expect(first.files).toContain(".monoatlas/config.yaml");
    expect(first.files.filter((file: string) => file.endsWith("/.monoatlas/AGENTS.md") || file === ".monoatlas/AGENTS.md"))
      .toEqual([".monoatlas/AGENTS.md"]);
    expect(first.files).toContain(".monoatlas/index.js");
    expect(first.files).toContain(".monoatlas/sync-state.json");
    expect(first.files).toContain("package.json");
    expect(first.files).toContain("client/src/app/main.ts");
    expect(first.files).toContain("client/src/features/example/index.ts");
    expect(first.files).toContain("client/src/shared/ui/styles/globals.css");
    expect(first.files).not.toContain("client/src/assets/.gitkeep");
    expect(first.files).not.toContain("client/src/shared/lib/.gitkeep");
    expect(first.files).not.toContain("client/src/features/example/ui/components/view-model.ts");
    expect([...first.directories].sort()).toEqual(first.projection.filter((entry) => entry.kind === "directory").map((entry) => entry.path).sort());
    expect([...first.files].sort()).toEqual(first.projection.filter((entry) => entry.kind === "file").map((entry) => entry.path).sort());
    expect(first.directories).not.toContain("packages/example-package");
    expect(first.files).not.toContain("packages/.gitkeep");
    expect(first.entries).toHaveLength(first.directories.length + first.files.length);
    expect(first.entries).toContainEqual(expect.objectContaining({ path: "client/src/features/example", reason: expect.objectContaining({ code: "selected-feature" }) }));
    expect(first.entries.every((entry) => entry.reason.message.length > 0)).toBe(true);
    const sourceFiles = first.projection.filter((entry) => !entry.technical && entry.kind === "file");
    expect(first.files).toContain(".monoatlas/config/applications.yaml");
    expect(first.files).toContain(".monoatlas/config/tooling.yaml");
    const rawConfig = seedConfiguration(first.projection);
    expect(seedObject(rawConfig, "applications", "client", "architecture").version).toBe(2);
    expect(seedObject(rawConfig, "applications", "client", "architecture").features).toHaveProperty("example");
    expect(readRepositoryConfiguration(rawConfig)).toHaveProperty("applications.client.architecture.features.example");
    expect(sourceFiles.length).toBeGreaterThan(2);
    const metadataByPath = new Map(first.entries.map((entry) => [entry.path, entry]));
    expect(sourceFiles.map(({ path }) => [path, metadataByPath.get(path)?.content]))
      .toEqual(sourceFiles.map(({ path, content }) => [path, content]));
    for (const sourceFile of sourceFiles) {
      expect(metadataByPath.get(sourceFile.path)).toMatchObject({
        path: sourceFile.path,
        ...("contentKind" in sourceFile ? { contentKind: sourceFile.contentKind } : {}),
        ...("templateId" in sourceFile ? { templateId: sourceFile.templateId } : {}),
      });
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("creates the full base projection and treats an unchanged repeat as a no-op", () => {
    const root = createRoot();

    const options = { selection: { starters: true } };
    const created = seedWorkspace(root, options);
    const repeated = seedWorkspace(root, options);
    const packageJson = seedJson(fs.readFileSync(path.join(root, "client/package.json"), "utf8"));
    const rawConfig = seedConfigurationOnDisk(root);
    expect(seedObject(rawConfig, "applications", "client", "architecture").version).toBe(2);
    expect(seedObject(rawConfig, "applications", "client", "architecture").features).toHaveProperty("example");
    const config = readRepositoryConfiguration(rawConfig);
    const knip = seedJson(fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8"));

    expect(created.files).toContain(".monoatlas/tsconfig.eslint.json");
    const guide = fs.readFileSync(path.join(root, ".monoatlas/AGENTS.md"), "utf8");
    const instructions = fs.readFileSync(new URL("../../../../../.monoatlas/AGENTS.md", import.meta.url), "utf8");
    const [shared, local] = instructions.split("<!-- repository-specific guidance -->");
    expect(shared.trim()).toContain("Working with MonoAtlas and CodeGraph");
    expect(local).toContain("tests run --gate ci");
    expect(guide.startsWith(shared.trimEnd())).toBe(true);
    expect(guide).not.toContain("packages/cli/bin/matlas.js");
    expect(guide).toContain("tests run --gate generated-primary");
    const guidePath = path.join(root, ".monoatlas/AGENTS.md");
    fs.unlinkSync(guidePath);
    expect(ensureCustomRulesScaffold(root).created).toContain("AGENTS.md");
    expect(fs.readFileSync(guidePath, "utf8")).toBe(guide);
    expect(guide).toContain("npm exec --no -- matlas check");
    expect(created.files).not.toContain("client/src/assets/.gitkeep");
    expect(created.files).not.toContain("client/src/shared/lib/.gitkeep");
    expect(repeated.files).toEqual([]);
    expect(repeated.directories).toEqual([]);
    expect(seedObject(packageJson, "scripts").check).toBe("matlas check");
    expect(packageJson.type).toBe("module");
    expect(config.applications.client.architecture).toMatchObject({ profile: "feature-layered", version: 2 });
    expect(config.applications.client.scaffolding).toMatchObject({ version: 1, selection: { excluded: [], examples: [] } });
    expect(seedObject(config.tooling.tools, "knip").config).toBe(".monoatlas/knip.json");
    expect(seedObject(knip, "workspaces", "client").entry).toEqual(["src/features/example/index.ts", "src/app/main.ts", "tests/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}", "tests/setup.ts", "tests/e2e/**/*.e2e.test.ts"]);
    expect(repeated.entries).toEqual([]);
    expect(fs.existsSync(path.join(root, "client/src/app/main.ts"))).toBe(true);
    expect(fs.readFileSync(path.join(root, "client/src/app/main.ts"), "utf8")).toBe(created.entries.find((entry) => entry.path === "client/src/app/main.ts")?.content);
    expect(fs.readFileSync(path.join(root, "client/src/features/example/index.ts"), "utf8"))
      .toContain("export { GreetingFeature }");
  });

  it("supports custom paths, feature names, and architecture variants", () => {
    const root = createRoot();
    const result = seedWorkspace(root, {
      applications: { storefront: { kind: "react-client", root: "web/client" } },
      paths: { packages: null },
      featureName: "billing",
      selection: { starters: true },
      architecture: {
        version: 2,
        extensions: { "backend-integration": true },
        decisions: { "api-contracts": "dto", "http-client": "feature" },
        layers: { domain: "core" },
      },
    });

    expect(result.files).toContain("web/client/src/features/billing/index.ts");
    expect(result.files).toContain("web/client/src/features/billing/infrastructure/api/dto/transport.types.ts");
    expect(result.files).toContain("web/client/src/features/billing/infrastructure/api/mappers/mappers.ts");
    expect(result.files).toContain("web/client/src/features/billing/infrastructure/http/client.ts");
    expect(result.files).not.toContain("web/client/src/features/billing/core/.gitkeep");
    expect(result.files).not.toContain("packages/.gitkeep");
    expect(fs.existsSync(path.join(root, "web/client/src/app/main.ts"))).toBe(true);
    expect(projectedConfig(root)
      .applications.storefront.architecture).toHaveProperty("layers.domain", "core");
    const readme = fs.readFileSync(path.join(root, "web/client/README.md"), "utf8");
    const change = seedJson(readme.match(/```json\n([\s\S]*?)```/)?.[1]);
    expect(change.scope).toEqual({ kind: "application", applicationId: "storefront" });
    if (typeof change.kind !== "string") throw new Error("Missing README change kind.");
    const changePlan = planRepositoryChange({ root, change: { ...change, kind: change.kind } });
    expect(changePlan).toMatchObject({ status: "requires-work", blockers: [] });
    expect(changePlan.tasks).toContainEqual(expect.objectContaining({ code: "realize-extension", automatic: false }));
  });

  it.each([
    ["default client", undefined, "client/src"],
    ["nested frontend", "frontend", "frontend/src"],
    ["web client", "web/client", "web/client/src"],
    ["arbitrary nested client", "workspace/client/application", "workspace/client/application/src"],
    ["client directory", "client", "client/src"],
  ])("derives seed tooling paths from the %s application root and reseeds them stably", (_label, applicationRoot, expectedSource) => {
    const root = createRoot();
    const options = applicationRoot === undefined ? {} : {
      applications: { client: { kind: "react-client" as const, root: applicationRoot } },
    };
    const created = seedWorkspace(root, options);
    const repeated = seedWorkspace(root, options);
    const byPath = new Map(created.projection.map((entry) => [entry.path, entry.content]));
    const config = projectedConfig(root);
    const knip = seedJson(byPath.get(".monoatlas/knip.json"));
    const tsconfig = seedJson(byPath.get("tsconfig.json"));

    if (!("paths" in created.design)) throw new Error("Expected a client seed design.");
    expect(created.design.paths).toMatchObject({ source: expectedSource, features: `${expectedSource}/features` });
    expect(created.files).toContain(`${expectedSource}/app/main.ts`);
    expect(created.files).toContain(`${expectedSource}/features/example/index.ts`);
    expect(config.workspaces.client.root).toBe(applicationRoot ?? "client");
    expect(config.tooling.paths).toMatchObject({ source: expectedSource, features: `${expectedSource}/features` });
    const workspaceSource = expectedSource.slice((applicationRoot ?? "client").length + 1);
    expect(byPath.get(`${applicationRoot ?? "client"}/index.html`)).toContain(`/${workspaceSource}/app/main.ts`);
    expect(byPath.get(`${applicationRoot ?? "client"}/vite.config.js`)).toContain(`./${workspaceSource}`);
    expect(seedObject(tsconfig, "compilerOptions", "paths")["@/*"]).toEqual([`./${expectedSource}/*`]);
    const workspace = applicationRoot ?? "client";
    const source = `${expectedSource.slice(workspace.length + 1)}`;
    const tests = created.design.paths.tests?.slice(workspace.length + 1);
    expect(seedObject(knip, "workspaces", workspace).entry).toEqual([`${source}/features/example/index.ts`, `${source}/app/main.ts`, `${tests}/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`, `${tests}/setup.ts`, `${tests}/e2e/**/*.e2e.test.ts`]);
    expect(repeated.files).toEqual([]);
    expect(repeated.directories).toEqual([]);
    expect(repeated.entries).toEqual([]);

    syncWorkspace(root);
    expect(loadConfig(root).tooling.paths).toMatchObject({ source: expectedSource, features: `${expectedSource}/features` });
    const syncedKnip = seedJson(fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8"));
    expect(seedObject(syncedKnip, "workspaces", workspace).entry).toEqual([`${source}/features/example/index.ts`, `${source}/app/main.ts`, `${tests}/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}`, `${tests}/setup.ts`, `${tests}/e2e/**/*.e2e.test.ts`]);
  });

  it("keeps the selected profile and Knip entry when the seed is synchronized", () => {
    const root = createRoot();
    seedWorkspace(root);

    syncWorkspace(root);

    const config = loadConfig(root);
    const knip = seedJson(fs.readFileSync(path.join(root, ".monoatlas/knip.json"), "utf8"));
    expect(config.applications.client.architecture).toMatchObject({ profile: "feature-layered", version: 2 });
    expect(seedObject(knip, "workspaces", "client").entry).toEqual(["src/features/example/index.ts", "src/app/main.ts", "tests/**/*.{unit,integration,e2e}.test.{js,jsx,ts,tsx,mjs,mts,cjs,cts}", "tests/setup.ts", "tests/e2e/**/*.e2e.test.ts"]);
  });

  it("preflights all conflicts before creating any files or directories", () => {
    const root = createRoot();
    fs.writeFileSync(path.join(root, "package.json"), "{\"user\":true}\n");

    expect(() => seedWorkspace(root)).toThrow(/different content: package\.json/);
    expect(fs.readdirSync(root)).toEqual(["package.json"]);
  });

  it("preserves user edits and rejects file-directory conflicts", () => {
    const root = createRoot();
    seedWorkspace(root);
    fs.writeFileSync(path.join(root, ".monoatlas/config.yaml"), "user configuration\n");

    expect(() => seedWorkspace(root)).toThrow(/different content: \.monoatlas\/config\.yaml/);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8"))
      .toBe("user configuration\n");

    const secondRoot = createRoot();
    fs.mkdirSync(path.join(secondRoot, "client"));
    fs.mkdirSync(path.join(secondRoot, "client/src/features/example/index.ts"), { recursive: true });
    expect(() => seedWorkspace(secondRoot)).toThrow(/conflicts with an existing directory/);
    expect(fs.readdirSync(secondRoot, { withFileTypes: true }).map((entry) => entry.name))
      .toEqual(["client"]);
  });

  it("rejects symlinked roots, directory ancestors, and dangling file targets", () => {
    const parent = createRoot();
    const root = path.join(parent, "root");
    const external = path.join(parent, "external");
    fs.mkdirSync(root);
    fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(root, "client"), "dir");
    expect(() => seedWorkspace(root)).toThrow(/symbolic link/);

    const danglingRoot = path.join(parent, "dangling-root");
    fs.mkdirSync(danglingRoot);
    fs.mkdirSync(path.join(danglingRoot, ".monoatlas"));
    fs.symlinkSync(path.join(parent, "absent-target"), path.join(danglingRoot, ".monoatlas/config.yaml"));
    expect(() => seedWorkspace(danglingRoot)).toThrow(/symbolic link/);
    expect(fs.existsSync(path.join(parent, "absent-target"))).toBe(false);
  });

  it("rolls back its own files and directories after a later write fails", () => {
    const root = createRoot();
    let writes = 0;
    const restore = interceptSeedWrites(({ write }) => {
      writes += 1;
      if (writes === 2) throw new Error("simulated later write failure");
      return write();
    });

    try {
      expect(() => seedWorkspace(root)).toThrow("simulated later write failure");
    } finally {
      restore();
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("cleans up a partially written file only while its tracked bytes remain", () => {
    const root = createRoot();
    let writes = 0;
    const restore = interceptSeedWrites(({ write }) => {
      writes += 1;
      if (writes === 1) return write(3);
      throw new Error("simulated partial write failure");
    });

    try {
      expect(() => seedWorkspace(root)).toThrow("simulated partial write failure");
    } finally {
      restore();
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("preserves a later edit to a file created by the failed seed", () => {
    const root = createRoot();
    const originalWriteFile = fs.writeFileSync;
    let writes = 0;
    let editedFile: string | undefined;
    const restore = interceptSeedWrites(({ filename, write }) => {
      writes += 1;
      if (writes === 2) throw new Error("simulated later write failure");
      const result = write();
      if (writes === 1) {
        editedFile = filename;
        originalWriteFile.call(fs, editedFile, "concurrent user edit\n", { encoding: "utf8", flag: "w" });
      }
      return result;
    });

    try {
      expect(() => seedWorkspace(root)).toThrow("simulated later write failure");
    } finally {
      restore();
    }
    if (!editedFile) throw new Error("Expected an intercepted seed write.");
    expect(fs.readFileSync(editedFile, "utf8")).toBe("concurrent user edit\n");
  });

  it("keeps an inode replacement and foreign files in created directories", () => {
    const root = createRoot();
    const firstDirectory = seedWorkspace(root, { dryRun: true }).directories[0];
    const originalWriteFile = fs.writeFileSync;
    let writes = 0;
    let replacedFile: string | undefined;
    const restore = interceptSeedWrites(({ filename, write }) => {
      writes += 1;
      if (writes === 2) throw new Error("simulated later write failure");
      const result = write();
      if (writes === 1) {
        replacedFile = filename;
        fs.unlinkSync(replacedFile);
        originalWriteFile.call(fs, replacedFile, "replacement inode\n", { encoding: "utf8", flag: "wx" });
        const foreignFile = path.join(root, firstDirectory, "later-user-file.txt");
        originalWriteFile.call(fs, foreignFile, "keep this directory\n", { encoding: "utf8", flag: "wx" });
      }
      return result;
    });

    try {
      expect(() => seedWorkspace(root)).toThrow("simulated later write failure");
    } finally {
      restore();
    }
    if (!replacedFile) throw new Error("Expected an intercepted seed write.");
    expect(fs.readFileSync(replacedFile, "utf8")).toBe("replacement inode\n");
    expect(fs.readFileSync(path.join(root, firstDirectory, "later-user-file.txt"), "utf8")).toBe("keep this directory\n");
  });

  it("does not traverse a replaced symlink ancestor during rollback", () => {
    const root = createRoot();
    const external = path.join(root, "external");
    const monoatlas = path.join(root, ".monoatlas");
    const moved = path.join(root, ".monoatlas-moved");
    fs.mkdirSync(external);
    let replaced = false;
    const restore = interceptSeedWrites(({ filename, write }) => {
      const result = write();
      if (!replaced && filename === path.join(monoatlas, "config.yaml")) {
        fs.renameSync(monoatlas, moved);
        fs.symlinkSync(external, monoatlas, "dir");
        replaced = true;
        throw new Error("simulated failure after ancestor replacement");
      }
      return result;
    });

    try {
      expect(() => seedWorkspace(root)).toThrow("simulated failure after ancestor replacement");
    } finally {
      restore();
    }
    expect(replaced).toBe(true);
    expect(fs.readFileSync(path.join(moved, "config.yaml"), "utf8")).toBeTruthy();
    expect(fs.readdirSync(external)).toEqual([]);
    expect(fs.lstatSync(monoatlas).isSymbolicLink()).toBe(true);
  });
});
