import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { seedWorkspace } from "@/workspace/seed-workspace.js";
import { syncWorkspace } from "@/workspace/sync-workspace.js";

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-seed-"));
  roots.push(root);
  return root;
}

describe("seedWorkspace", () => {
  it("previews the complete deterministic projection and its source file contents without writing", () => {
    const root = createRoot();

    const first = seedWorkspace(root, { dryRun: true });
    const second = seedWorkspace(root, { dryRun: true });

    expect(first).toEqual(second);
    expect(first.files).toContain(".repoatlas/config.yaml");
    expect(first.files).toContain(".repoatlas/index.js");
    expect(first.files).toContain(".repoatlas/sync-state.json");
    expect(first.files).toContain("package.json");
    expect(first.files).toContain("src/app/main.ts");
    expect(first.files).toContain("src/features/example/index.ts");
    expect(first.files).toContain("src/assets/.gitkeep");
    expect(first.files).toContain("src/shared/lib/.gitkeep");
    expect(first.files).toContain("src/features/example/ui/components/view-model.ts");
    expect([...first.directories].sort()).toEqual(first.projection.filter((entry) => entry.kind === "directory").map((entry) => entry.path).sort());
    expect([...first.files].sort()).toEqual(first.projection.filter((entry) => entry.kind === "file").map((entry) => entry.path).sort());
    expect(first.directories).not.toContain("packages/example-package");
    expect(first.files).not.toContain("packages/.gitkeep");
    expect(first.entries).toHaveLength(first.directories.length + first.files.length);
    expect(first.entries).toContainEqual(expect.objectContaining({ path: "src/features/example", reason: expect.objectContaining({ code: "selected-feature" }) }));
    expect(first.entries.every((entry) => entry.reason.message.length > 0)).toBe(true);
    const sourceFiles = first.projection.filter((entry) => !entry.technical && entry.kind === "file");
    expect(sourceFiles.length).toBeGreaterThan(10);
    for (const sourceFile of sourceFiles) {
      expect(first.entries.find((entry) => entry.path === sourceFile.path)).toMatchObject({
        contentKind: sourceFile.contentKind, templateId: sourceFile.templateId, content: sourceFile.content,
      });
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("creates the full base projection and treats an unchanged repeat as a no-op", () => {
    const root = createRoot();

    const created = seedWorkspace(root);
    const repeated = seedWorkspace(root);
    const packageJson = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    const config = JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8"));
    const knip = JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/knip.json"), "utf8"));

    expect(created.files).toContain(".repoatlas/tsconfig.eslint.json");
    expect(created.files).toContain("src/assets/.gitkeep");
    expect(created.files).toContain("src/shared/lib/.gitkeep");
    expect(repeated.files).toEqual([]);
    expect(repeated.directories).toEqual([]);
    expect(packageJson.scripts.check).toBe("repoatlas check");
    expect(packageJson.type).toBe("module");
    expect(config.architecture).toMatchObject({ profile: "feature-layered", version: 2 });
    expect(config.scaffolding).toMatchObject({ version: 1, selection: { excluded: [], examples: [] } });
    expect(knip.entry).toEqual(["src/features/example/index.ts", "src/app/main.ts", "e2e/**/*.spec.ts"]);
    expect(repeated.entries).toEqual([]);
    expect(fs.existsSync(path.join(root, "src/app/main.ts"))).toBe(true);
    expect(fs.readFileSync(path.join(root, "src/app/main.ts"), "utf8")).toBe(created.entries.find((entry) => entry.path === "src/app/main.ts").content);
    expect(fs.readFileSync(path.join(root, "src/features/example/index.ts"), "utf8"))
      .toContain("export { GreetingFeature }");
  });

  it("supports custom paths, feature names, and architecture variants", () => {
    const root = createRoot();
    const result = seedWorkspace(root, {
      paths: { source: "client/src", features: "client/src/capabilities", packages: null, tests: "client/test" },
      featureName: "billing",
      architecture: {
        version: 2,
        extensions: { "backend-integration": true },
        decisions: { "api-contracts": "dto", "http-client": "feature" },
        layers: { domain: "core" },
      },
    });

    expect(result.files).toContain("client/src/capabilities/billing/index.ts");
    expect(result.files).toContain("client/src/capabilities/billing/infrastructure/api/dto/transport.types.ts");
    expect(result.files).toContain("client/src/capabilities/billing/infrastructure/api/mappers/mappers.ts");
    expect(result.files).toContain("client/src/capabilities/billing/infrastructure/http/client.ts");
    expect(result.files).not.toContain("client/src/capabilities/billing/core/.gitkeep");
    expect(result.files).not.toContain("packages/.gitkeep");
    expect(fs.existsSync(path.join(root, "client/src/app/main.ts"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")).architecture.layers.domain).toBe("core");
  });

  it("keeps the selected profile and Knip entry when the seed is synchronized", () => {
    const root = createRoot();
    seedWorkspace(root);

    syncWorkspace(root);

    const config = JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8"));
    const knip = JSON.parse(fs.readFileSync(path.join(root, ".repoatlas/knip.json"), "utf8"));
    expect(config.architecture).toMatchObject({ profile: "feature-layered", version: 2 });
    expect(knip.entry).toEqual(["src/features/example/index.ts", "src/app/main.ts", "e2e/**/*.spec.ts"]);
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
    fs.writeFileSync(path.join(root, ".repoatlas/config.yaml"), "user configuration\n");

    expect(() => seedWorkspace(root)).toThrow(/different content: \.repoatlas\/config\.yaml/);
    expect(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8"))
      .toBe("user configuration\n");

    const secondRoot = createRoot();
    fs.mkdirSync(path.join(secondRoot, "src"));
    fs.mkdirSync(path.join(secondRoot, "src/features/example/index.ts"), { recursive: true });
    expect(() => seedWorkspace(secondRoot)).toThrow(/conflicts with an existing directory/);
    expect(fs.readdirSync(secondRoot, { withFileTypes: true }).map((entry) => entry.name))
      .toEqual(["src"]);
  });

  it("rejects symlinked roots, directory ancestors, and dangling file targets", () => {
    const parent = createRoot();
    const root = path.join(parent, "root");
    const external = path.join(parent, "external");
    fs.mkdirSync(root);
    fs.mkdirSync(external);
    fs.symlinkSync(external, path.join(root, "src"), "dir");
    expect(() => seedWorkspace(root)).toThrow(/symbolic link/);

    const danglingRoot = path.join(parent, "dangling-root");
    fs.mkdirSync(danglingRoot);
    fs.mkdirSync(path.join(danglingRoot, ".repoatlas"));
    fs.symlinkSync(path.join(parent, "absent-target"), path.join(danglingRoot, ".repoatlas/config.yaml"));
    expect(() => seedWorkspace(danglingRoot)).toThrow(/symbolic link/);
    expect(fs.existsSync(path.join(parent, "absent-target"))).toBe(false);
  });
});
