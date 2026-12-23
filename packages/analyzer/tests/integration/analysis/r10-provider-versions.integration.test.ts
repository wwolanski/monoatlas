/*
 * @scenario-id monoatlas-analyzer-analysis-r10-provider-versions
 * @targets package:analyzer
 * @scenario skips unsupported client ESLint while retaining completed native checks
 * @flow Read a configured repository → run analyzer stages → inspect diagnostics and execution evidence.
 * @expect The analyzer reports the verified result: skips unsupported client ESLint while retaining completed native checks
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, it, vi } from "vitest";

const { spawnSync } = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock(import("node:child_process"), async (importOriginal) => {
  const actual = await importOriginal();
  return { spawnSync: new Proxy(spawnSync, { apply(target, thisArg, args) {
    // Repository discovery may invoke Git; only provider processes are gated here.
    return Reflect.apply(args[0] === "git" ? actual.spawnSync : target, thisArg, args) as ReturnType<typeof actual.spawnSync>;
  } }) };
});

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceClientAnalysis } from "../../../src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspacePackageAnalysis } from "../../../src/features/analysis/composition/workspace-package-analysis.js";
import { runWorkspaceTypecheck } from "../../../src/features/analysis/infrastructure/typescript/workspace-typecheck.js";

const roots: string[] = [];
function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-provider-version-"));
  roots.push(root);
  return root;
}
function write(root: string, relative: string, contents: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}
function unsupported(name = "eslint", project?: string) {
  return { providers: [{ name, ...(project ? { project } : {}), status: "available", compatible: false,
    version: "8.0.0", requiredRange: "^9.39.0" }] };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
  spawnSync.mockReset();
});

describe("provider version gates", () => {
  it("skips unsupported client ESLint while retaining completed native checks", async () => {
    const root = makeRoot();
    const repository = repositoryModelConfig({ apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] }],
      servers: [], packages: [], unmanaged: [] });
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const file = "apps/storefront/src/main.jsx";
    write(root, file, "export const app = true;\n");
    const result = await runWorkspaceClientAnalysis({ root, config, inventory: { files: [
      { path: file, workspaceId: application.workspaceId, owner: { ...application.owner, kind: "business-unit" } },
    ] }, command: "check", toolchain: unsupported() });

    assert.equal(spawnSync.mock.calls.length, 0);
    assert.ok(result.execution.some(({ status }) => status === "completed"), JSON.stringify(result));
    assert.ok(result.execution.some(({ status, executor }) => status === "failed" && executor.provider === "eslint"), JSON.stringify(result));
    assert.ok(result.errors.some(({ code }) => code === "unsupported-provider"), JSON.stringify(result));
  });

  it("honors disabled ESLint before unsupported metadata for clients and packages", async () => {
    const root = makeRoot();
    const repository = repositoryModelConfig({ apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] }],
      servers: [], packages: [], unmanaged: [] });
    repository.tooling.tools.eslint.enabled = false;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const client = await runWorkspaceClientAnalysis({ root, config, inventory: { files: [] }, command: "lint", toolchain: unsupported() });
    assert.ok(client.execution.some(({ status, executor }) => status === "disabled" && executor.provider === "eslint"));
    assert.equal(client.errors.some(({ code }) => code === "unsupported-provider"), false);

    const packages = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "core", workspaceId: "core", root: "packages/core", name: "@example/core", capabilities: ["node"] },
    ] });
    packages.tooling.tools.eslint.enabled = true;
    packages.packages.core.policy.enabled = false;
    const packageConfig = { ...packages, model: resolveRepositoryModel(packages) };
    const packageResult = await runWorkspacePackageAnalysis({ root, config: packageConfig,
      inventory: { files: [{ path: "packages/core/src/index.js", workspaceId: "core" }] },
      command: "lint", toolchain: unsupported() });
    assert.ok(packageResult.execution.some(({ status }) => status === "disabled"));
    assert.equal(packageResult.errors.some(({ code }) => code === "unsupported-provider"), false);
    assert.equal(spawnSync.mock.calls.length, 0);
  });

  it("does not invoke TypeScript for an explicitly selected unsupported project", () => {
    const root = makeRoot();
    const fixture = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "core", workspaceId: "core", root: "packages/core", name: "@example/core", capabilities: ["node"] },
    ] });
    fixture.tooling.typescript.projects = ["packages/core/tsconfig.json"];
    fixture.tooling.tools.typecheck.enabled = true;
    fixture.tooling.tools.typecheck.projects = ["packages/core/tsconfig.json"];
    const config = { ...fixture, model: resolveRepositoryModel(fixture) };
    const pkg = config.model.packages[0];
    write(root, "packages/core/package.json", JSON.stringify({ name: "@example/core", version: "1.0.0" }));
    write(root, "packages/core/tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true }, include: ["src/**/*.ts"] }));
    write(root, "packages/core/src/index.ts", "export const value: string = 'ok';\n");
    const inventory = { nodes: [
      { id: "$root", root: ".", workspaceId: "$root", owner: { kind: "repository" }, managed: true },
      { id: "core", root: "packages/core", workspaceId: "core", owner: pkg.owner, managed: true },
    ], files: [{ path: "packages/core/src/index.ts", workspaceId: "core" }], excluded: [] };
    const result = runWorkspaceTypecheck(root, config, inventory, 5_000, null,
      unsupported("typescript", "packages/core/tsconfig.json"));

    assert.equal(spawnSync.mock.calls.length, 0);
    assert.ok(result.errors.some(({ code }) => code === "unsupported-provider"), JSON.stringify(result));
    assert.ok(result.records.some(({ status }) => status === "failed"), JSON.stringify(result));
  });
});
