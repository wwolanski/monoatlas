/*
 * @scenario-id monoatlas-analyzer-workspace-cs2-extension-regressions
 * @targets package:analyzer
 * @scenario recognizes only a neutral empty literal without importing candidate code
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: recognizes only a neutral empty literal without importing candidate code
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (importOriginal) => ({
  ...await importOriginal<typeof ChildProcess>(), spawn,
}));

import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { runWorkspaceClientAnalysis } from "../../../src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspacePackageAnalysis } from "../../../src/features/analysis/composition/workspace-package-analysis.js";
import { hasGeneratedNoopExtension } from "../../../src/features/analysis/infrastructure/extensions/generated-noop-extension.js";
import { GENERATED_NOOP_EXTENSION_SOURCE } from "../../../src/features/rules/domain/extensions.js";

import type * as ChildProcess from "node:child_process";

const roots: string[] = [];

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cs2-extension-"));
  roots.push(root);
  return root;
}

function write(root: string, file: string, contents: string) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
  return target;
}

function mockedLintWorker() {
  const child = new EventEmitter() as EventEmitter & { stderr: EventEmitter; send: (request: { files: string[] }, callback?: (error: null) => void) => void; kill: () => void };
  child.stderr = new EventEmitter();
  child.send = (request, callback) => {
    queueMicrotask(() => {
      child.emit("message", { body: JSON.stringify({
        results: request.files.map((filePath: string) => ({ filePath, messages: [] })), execution: [],
      }) });
      callback?.(null);
    });
  };
  child.kill = () => { queueMicrotask(() => child.emit("close", 0, null)); };
  return child;
}

afterEach(() => {
  spawn.mockReset();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("canonical workspace extensions", () => {
  it("recognizes only a neutral empty literal without importing candidate code", () => {
    const root = makeRoot();
    const marker = path.join(root, "executed");
    const variants = [
      `globalThis.__monoatlasSideEffect = true;\n${GENERATED_NOOP_EXTENSION_SOURCE}`,
      'const rules = {}; Object.defineProperty(rules, "x", { get() { return {}; } }); export default { name: "repository-custom-rules", rules, checks: [] };\n',
      'const rules = { ...{} }; export default { name: "repository-custom-rules", rules, checks: [] };\n',
      'import "./side-effect.js"; export default { name: "repository-custom-rules", rules: {}, checks: [] };\n',
      'export default { name: "repository-custom-rules", rules: { custom: {} }, checks: [] };\n',
      'export default { name: "repository-custom-rules", rules: {}, checks: [() => { globalThis.__monoatlasSideEffect = true; }] };\n',
    ];
    const historical = `// Keep repository-owned rules and checks here when the repository needs them.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};
`;
    const formatted = `// Formatting and comments do not change this static no-op.
export default {
  "name": 'repository-custom-rules',
  "rules": {},
  'checks': [],
};
`;

    write(root, ".monoatlas/index.js", GENERATED_NOOP_EXTENSION_SOURCE);
    expect(hasGeneratedNoopExtension(root)).toBe(true);
    write(root, ".monoatlas/index.js", historical);
    expect(hasGeneratedNoopExtension(root)).toBe(true);
    write(root, ".monoatlas/index.js", formatted);
    expect(hasGeneratedNoopExtension(root)).toBe(true);
    for (const source of variants) {
      write(root, ".monoatlas/index.js", source.replaceAll("SIDE_EFFECT_FILE", marker));
      expect(hasGeneratedNoopExtension(root)).toBe(false);
    }
    expect(Reflect.get(globalThis, "__monoatlasSideEffect")).toBeUndefined();
  });

  it("runs client lint with both the generated extension and repository-owned extension code", async () => {
    const root = makeRoot();
    const repository = repositoryModelConfig({
      apps: [{ id: "renderer", workspaceId: "renderer", root: "apps/renderer", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const file = "apps/renderer/src/main.js";
    write(root, file, "export {};\n");
    write(root, ".monoatlas/index.js", GENERATED_NOOP_EXTENSION_SOURCE);
    const inventory = { issues: [], excluded: [], nodes: [], files: [{ path: file, workspaceId: application.workspaceId,
      owner: application.units[0].owner }] };
    spawn.mockImplementation(mockedLintWorker);

    const allowed = await runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: resolveWorkspaceAnalysisScope({ inventory, model: config.model }), command: "lint", projects: [] });
    expect(spawn).toHaveBeenCalledOnce();
    expect(allowed.errors).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringContaining("cannot be projected safely") }),
    ]));

    spawn.mockClear();
    write(root, ".monoatlas/index.js", 'export default { ...{ name: "repository-custom-rules", rules: {}, checks: [] } };\n');
    const rejected = await runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: resolveWorkspaceAnalysisScope({ inventory, model: config.model }), command: "lint", projects: [] });
    expect(spawn).toHaveBeenCalledOnce();
    expect(rejected.execution.some(({ status }) => ["unsupported", "failed"].includes(status))).toBe(false);
  });

  it("runs package lint with the repository-owned extension", async () => {
    const root = makeRoot();
    const repository = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "shared", workspaceId: "shared", root: "packages/shared", name: "@example/shared", capabilities: ["node"] },
    ] });
    repository.tooling.tools.eslint.enabled = true;
    repository.tooling.typescript.projects = [];
    repository.tooling.typescript.lintProject = null;
    repository.tooling.typescript.manifest = [];
    repository.tooling.tools.typecheck.projects = [];
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const pkg = config.model.packages[0];
    const file = "packages/shared/src/index.js";
    write(root, "packages/shared/package.json", JSON.stringify({ name: "@example/shared", version: "1.0.0", type: "module" }));
    write(root, file, "export {};\n");
    write(root, ".monoatlas/index.js", GENERATED_NOOP_EXTENSION_SOURCE);
    const inventory = { issues: [], excluded: [], nodes: [], files: [{ path: file, workspaceId: pkg.workspaceId, owner: pkg.owner }] };
    spawn.mockImplementation(mockedLintWorker);

    const allowed = await runWorkspacePackageAnalysis({ root, config: { ...config, packages: config.model.packages }, inventory, command: "lint" });
    expect(spawn).toHaveBeenCalledOnce();
    expect(allowed.errors).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ message: expect.stringContaining("cannot be projected safely") }),
    ]));

    spawn.mockClear();
    write(root, ".monoatlas/index.js", 'export default { name: "repository-custom-rules", rules: { check: {} }, checks: [] };\n');
    const rejected = await runWorkspacePackageAnalysis({ root, config: { ...config, packages: config.model.packages }, inventory, command: "lint" });
    expect(spawn).toHaveBeenCalledOnce();
    expect(rejected.execution.some(({ status }) => ["unsupported", "failed"].includes(status))).toBe(false);
  });
});
