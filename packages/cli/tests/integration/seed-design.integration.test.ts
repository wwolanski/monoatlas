/*
 * @scenario-id monoatlas-cli-seed-design
 * @targets package:cli
 * @scenario projects multiple feature-local presets, selections, and custom roots
 * @flow Invoke the MonoAtlas CLI → pass arguments with a temporary repository → inspect output or filesystem changes.
 * @expect The CLI satisfies this scenario: projects multiple feature-local presets, selections, and custom roots
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createSeedDesign, createSeedProject, projectOwnerArchitecture } from "@monoatlas/analyzer/architecture";
import { afterEach, describe, expect, it } from "vitest";


const roots: string[] = [];
const cli = fileURLToPath(new URL("../../bin/matlas.js", import.meta.url));

function rootDirectory() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-seed-design-"));
  roots.push(root);
  return root;
}

function designFixture() {
  return createSeedDesign({
    architecture: {
      version: 2,
      features: {
        orders: {
          extensions: { "backend-integration": true },
          presets: { "backend-integration": { preset: "simple", version: 1 } },
        },
        billing: {
          extensions: { "backend-integration": true },
          presets: { "backend-integration": { preset: "advanced", version: 1 } },
        },
      },
    },
    applications: { client: { kind: "react-client", root: "app" } },
    paths: { packages: "modules" },
    featureNames: ["orders", "billing"],
    selection: {
      excluded: [{ nodeId: "repository.assets", owner: "repository" }],
      examples: [],
    },
  });
}

function runCli(root: string, args: string[], input?: string) {
  return spawnSync(globalThis.process.execPath, [cli, ...args], {
    cwd: root,
    encoding: "utf8",
    ...(input === undefined ? {} : { input }),
  });
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("seed design API and CLI transport", () => {
  it("projects multiple feature-local presets, selections, and custom roots", () => {
    const design = designFixture();
    const project = createSeedProject(design);

    expect(design).toMatchObject({
      apiVersion: "monoatlas.seed-design/v2",
      architecture: { features: { billing: expect.any(Object), orders: expect.any(Object) } },
      applications: { client: { kind: "react-client", root: "app" } },
      paths: { packages: "modules" },
      selection: { excluded: [{ nodeId: "repository.assets", owner: "repository" }] },
    });
    expect(project.references.map((reference) => reference.nodes.find(({ role }) => role === "feature")?.path)).toEqual([
      "app/src/features/billing",
      "app/src/features/orders",
    ]);
    expect(project.entries.map(({ path: entryPath }) => entryPath)).toContain("app/src/features/orders/infrastructure/api");
    expect(project.entries.map(({ path: entryPath }) => entryPath)).not.toContain("app/src/features/billing/infrastructure/api/dto");
    expect(project.references.flatMap(({ nodes }) => nodes.map(({ path: nodePath }) => nodePath))).toContain("app/src/features/billing/infrastructure/api/dto");
    expect(project.entries.map(({ path: entryPath }) => entryPath)).not.toContain("app/src/assets");
    expect(project.entries.map(({ path: entryPath }) => entryPath)).toContain("modules");
    expect(project.entries.map(({ path: entryPath }) => entryPath)).toContain("app/tests");
    expect(project.design.architecture.features.orders.presets["backend-integration"]).toEqual({ preset: "simple", version: 1 });
    expect(project.design.architecture.features.billing.presets["backend-integration"]).toEqual({ preset: "advanced", version: 1 });
  });

  it("writes the exact public project from a design file and round-trips it through dry-run stdin", () => {
    const root = rootDirectory();
    const design = designFixture();
    const project = createSeedProject(design);
    const designPath = path.join(root, "design.json");
    fs.writeFileSync(designPath, `${JSON.stringify(design, null, 2)}\n`);

    const written = runCli(root, ["seed", "--design", "design.json", "--format=json", "--full"]);
    expect(written.status, written.stderr).toBe(0);
    const writeResult: unknown = JSON.parse(written.stdout);
    expect(writeResult).toHaveProperty("projection", project.entries);
    const writtenEntries = project.entries.map((entry) => {
      const target = path.join(root, entry.path);
      return entry.kind === "directory"
        ? { path: entry.path, kind: entry.kind, isDirectory: fs.statSync(target).isDirectory() }
        : { path: entry.path, kind: entry.kind, content: fs.readFileSync(target, "utf8") };
    });
    expect(writtenEntries).toEqual(project.entries.map((entry) => entry.kind === "directory"
      ? { path: entry.path, kind: entry.kind, isDirectory: true }
      : { path: entry.path, kind: entry.kind, content: entry.content }));

    const previewRoot = rootDirectory();
    const preview = runCli(previewRoot, ["seed", "--design", "-", "--dry-run", "--format=json", "--full"], JSON.stringify(design));
    expect(preview.status, preview.stderr).toBe(0);
    const previewResult: unknown = JSON.parse(preview.stdout);
    expect(previewResult).toHaveProperty("projection", project.entries);
    expect(fs.readdirSync(previewRoot)).toEqual([]);
  });

  it("rejects stale or unsupported design versions before producing a project", () => {
    const design = designFixture();
    expect(() => createSeedProject({ ...design, catalogFingerprint: "stale" })).toThrow(/catalog\/templates changed/i);
    const unsupported = { ...design };
    Reflect.set(unsupported, "apiVersion", "monoatlas.seed-design/v99");
    expect(() => createSeedProject(unsupported)).toThrow(/seed-design\/v2/i);
  });

  it("accepts a complete historical v1 design through the compatibility adapter and emits v2", () => {
    const root = rootDirectory();
    const current = designFixture();
    const historical = { ...current, apiVersion: "monoatlas.seed-design/v1",
      architecture: projectOwnerArchitecture("react-client", current.architecture).architecture,
      featureNames: Object.keys(current.architecture.features), runtime: "react-vite" };
    const filename = path.join(root, "historical.json");
    fs.writeFileSync(filename, JSON.stringify(historical));

    const result = runCli(root, ["seed", "--design", "historical.json", "--dry-run", "--format=json", "--full"]);

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toHaveProperty("design.apiVersion", "monoatlas.seed-design/v2");
    expect(fs.readdirSync(root)).toEqual(["historical.json"]);
  });

  it("rejects architecture-controlled directory exclusions in a persisted design before writing", () => {
    const root = rootDirectory();
    const base = designFixture();
    const excluded = [...base.selection.excluded, { nodeId: "feature.storage-dir", owner: "orders" }];
    const design = { ...base, selection: { ...base.selection, excluded } };
    const designPath = path.join(root, "design.json");
    fs.writeFileSync(designPath, `${JSON.stringify(design, null, 2)}\n`);

    const result = runCli(root, ["seed", "--design", "design.json", "--format=json"]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/feature\.storage-dir.*controlled by the architecture|architecture.*starter areas/i);
    expect(fs.readdirSync(root)).toEqual(["design.json"]);
  });

  it("rejects combining a design document with command-line architecture choices", () => {
    const root = rootDirectory();
    fs.writeFileSync(path.join(root, "design.json"), JSON.stringify(designFixture()));
    const result = runCli(root, ["seed", "--design", "design.json", "--feature", "orders", "--dry-run", "--format=json"]);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/--design cannot be combined/i);
    expect(fs.readdirSync(root)).toEqual(["design.json"]);
  });
});
