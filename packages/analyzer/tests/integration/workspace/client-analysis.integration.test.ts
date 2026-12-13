/*
 * @scenario-id monoatlas-analyzer-workspace-client-analysis
 * @targets package:analyzer
 * @scenario builds a private context from the selected canonical application
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: builds a private context from the selected canonical application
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

import { resolveRepositoryModel } from "@monoatlas/analyzer/architecture";


import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { createConfig } from "../../../src/features/analysis/composition/operations/create-config.js";
import { projectWorkspaceClientConfig, runWorkspaceClientAnalysis } from "../../../src/features/analysis/composition/workspace-client-analysis.js";
import { resolveWorkspaceAnalysisScope } from "../../../src/features/analysis/domain/analysis-scope.js";

import type { WorkspaceInventory } from "../../../src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { RepositoryModel } from "@monoatlas/analyzer/architecture";
import type * as ChildProcess from "node:child_process";

const roots: string[] = [];
const lintWorkers: MockLintWorker[] = [];

interface LintWorkerRequest {
  files: string[];
  applicationId: string;
  typescriptProject: string | null;
  config: { model: RepositoryModel };
  [key: string]: unknown;
}
interface MockLintWorker extends EventEmitter {
  stderr: EventEmitter;
  requests: LintWorkerRequest[];
  send(request: LintWorkerRequest, callback?: (error: Error | null) => void): void;
  kill(): void;
}

function mockedLintWorker(): MockLintWorker {
  const child = new EventEmitter() as MockLintWorker;
  child.stderr = new EventEmitter();
  child.requests = [];
  child.send = (request, callback) => {
    child.requests.push(request);
    queueMicrotask(() => {
      child.emit("message", { body: JSON.stringify({
        results: request.files.map((filePath: string) => ({ filePath, messages: [] })), execution: [],
      }) });
      callback?.(null);
    });
  };
  child.kill = () => { queueMicrotask(() => child.emit("close", 0, null)); };
  lintWorkers.push(child);
  return child;
}

function makeInventory(files: WorkspaceInventory["files"]): WorkspaceInventory {
  return { nodes: [], files, issues: [], excluded: [] };
}

function fullAnalysisScope(model: RepositoryModel) {
  return resolveWorkspaceAnalysisScope({
    inventory: { nodes: model.applications.map(({ workspaceId, root, owner }) => ({ id: workspaceId, root, owner, managed: true })), files: [] },
    model,
  });
}

function ownerHasApplicationId(owner: unknown, applicationId: string): boolean {
  return typeof owner === "object" && owner !== null && "applicationId" in owner && owner.applicationId === applicationId;
}

function evidencePackage(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("package" in value) || typeof value.package !== "string") return undefined;
  return value.package;
}

afterEach(() => {
  spawn.mockReset();
  lintWorkers.splice(0);
  roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe("workspace client owner context", () => {
  it("builds a private context from the selected canonical application", () => {
    const repository = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const projected = projectWorkspaceClientConfig({ root: "/tmp/repo", config, application });

    expect(projected).toMatchObject({
      root: "/tmp/repo",
      ownerRoot: "/tmp/repo/apps/storefront",
      ownerRootRelative: "apps/storefront",
      owner: application.owner,
      paths: { source: "apps/storefront/src", features: "apps/storefront/src/features", tests: "apps/storefront/tests", packages: null },
      packagePolicy: { enabled: false },
    });
    expect(Object.hasOwn(projected, "configVersion")).toBe(false);
    expect(Object.hasOwn(projected, "applications")).toBe(false);
  });

  it("keeps authored client test ownership separate across applications", () => {
    const repository = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.testing.roots = [
      { path: "apps/storefront/tests/src/features", ownership: "mirrored" },
      { path: "apps/admin/tests/src/features", ownership: "mirrored" },
    ];
    repository.applications.storefront.testing = {
      runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none",
    };
    repository.applications.admin.testing = null;
    const model = resolveRepositoryModel(repository);
    const config = {
      ...repository,
      model,
      tooling: {
        ...repository.tooling,
        testing: {
          ...repository.tooling.testing,
          client: { runner: "vitest", layout: "mirrored", environment: "node", coverage: "none" },
        },
      },
    };
    const [storefrontModel, adminModel] = config.model.applications;
    const withoutTesting = <Application extends { testing?: unknown }>(application: Application) => {
      return { ...application, testing: null };
    };
    const storefront = withoutTesting(storefrontModel);
    const admin = withoutTesting(adminModel);
    const storefrontProjection = projectWorkspaceClientConfig({ root: "/tmp/repo", config, application: storefront });
    const adminProjection = projectWorkspaceClientConfig({ root: "/tmp/repo", config, application: admin });

    expect(storefrontProjection.testing.client).toMatchObject({ environment: "jsdom", coverage: "none" });
    expect(storefrontProjection.testing.roots).toContainEqual({
      path: "apps/storefront/tests/src/features", ownership: "mirrored",
    });
    expect(Object.hasOwn(adminProjection.testing, "client")).toBe(false);
    expect(adminProjection.testing.roots).toContainEqual({
      path: "apps/admin/tests/src/features", ownership: "mirrored",
    });
    expect(adminProjection.testing.roots).not.toContainEqual({
      path: "apps/storefront/tests/src/features", ownership: "mirrored",
    });
  });

  it("uses the owning nonstandard TypeScript project for native style imports", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-style-alias-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: [{ id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.alias = "@client/src";
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const source = "apps/admin/src/app/main.tsx";
    const sourcePath = path.join(root, source);
    const globals = path.join(root, "apps/admin/src/shared/ui/styles/globals.css");
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    fs.mkdirSync(path.dirname(globals), { recursive: true });
    fs.writeFileSync(sourcePath, 'import "@admin/shared/ui/styles/globals.css";\n');
    fs.writeFileSync(globals, ":root { color-scheme: light; }\n");
    const projectPath = "apps/admin/tsconfig.app.json";
    fs.writeFileSync(path.join(root, projectPath), JSON.stringify({
      compilerOptions: { paths: { "@admin/*": ["./src/*"] } }, include: ["src/**/*.tsx"],
    }));
    const inventory = makeInventory([{ path: source, workspaceId: application.workspaceId,
      owner: application.units[0]?.owner ?? application.owner }]);
    const result = await runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: fullAnalysisScope(config.model), command: "repo",
      projects: [{ path: projectPath, workspaceId: application.workspaceId, owner: application.owner,
        fileNames: [sourcePath] }] });

    expect(result.errors.filter(({ stage }) => stage === "style-policy")).toEqual([]);
    expect(result.diagnostics.filter(({ provider }) => provider?.rule === "style-policy")).toEqual([]);
    for (const ruleId of ["STYLE-005", "STYLE-006"]) {
      expect(result.execution.find((entry) => entry.ruleId === ruleId)).toMatchObject({
        status: "completed", scope: { coverage: "observed" }, owner: application.owner,
      });
    }
  });

  it("combines native and lint client parts into the original single-owner result", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-parts-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: [{ id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const source = "apps/admin/src/app/main.js";
    const sourcePath = path.join(root, source);
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    fs.writeFileSync(sourcePath, "export const value = true;\n");
    const inventory = makeInventory([{ path: source, workspaceId: application.workspaceId,
      owner: application.units[0]?.owner ?? application.owner }]);
    spawn.mockImplementation(() => mockedLintWorker());
    const input: Parameters<typeof runWorkspaceClientAnalysis>[0] = {
      root, config, inventory, analysisScope: fullAnalysisScope(config.model), ownerWorkspaceIds: [application.workspaceId], command: "check",
    };

    const combined = await runWorkspaceClientAnalysis(input);
    const native = await runWorkspaceClientAnalysis({ ...input, clientPart: "native" });
    const lint = await runWorkspaceClientAnalysis({ ...input, clientPart: "lint" });

    expect({ diagnostics: [...native.diagnostics, ...lint.diagnostics], errors: [...native.errors, ...lint.errors],
      execution: [...native.execution, ...lint.execution] }).toEqual(combined);
    expect(native.execution.some(({ executor }) => executor?.provider === "eslint")).toBe(false);
    expect(lint.execution.length).toBeGreaterThan(0);
    expect(lint.execution.every(({ executor }) => executor?.provider === "eslint")).toBe(true);
  });

  it("reports a client projection failure only in the native part", async () => {
    const repository = repositoryModelConfig({
      apps: [{ id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const invalidModel = { ...config.model, applications: config.model.applications.map((application, index) =>
      index === 0 ? { ...application, root: "../outside" } : application) };
    const invalidConfig = { ...config, model: invalidModel };
    const input = { root: "/tmp/repo", config: invalidConfig, inventory: makeInventory([]), analysisScope: fullAnalysisScope(invalidModel), ownerWorkspaceIds: ["admin"] };

    const native = await runWorkspaceClientAnalysis({ ...input, clientPart: "native" });
    const lint = await runWorkspaceClientAnalysis({ ...input, clientPart: "lint" });

    expect(native.errors).toHaveLength(1);
    expect(lint.errors).toEqual([]);
    expect([...native.errors, ...lint.errors]).toHaveLength(1);
  });

  it("limits ESLint to source files owned by the current application", async () => {
    const repository = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.lintProject = null;
    repository.tooling.typescript.manifest = ["apps/*/src/**/*.tsx"];
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const [storefront, admin] = config.model.applications;
    const inventory = makeInventory([
      { path: "apps/storefront/src/main.tsx", workspaceId: storefront.workspaceId,
        owner: storefront.units[0]?.owner ?? storefront.owner },
      { path: "apps/storefront/src/unprojected.tsx", workspaceId: storefront.workspaceId,
        owner: storefront.units[0]?.owner ?? storefront.owner },
      { path: "apps/storefront/tests/setup.tsx", workspaceId: storefront.workspaceId,
        owner: storefront.units[0]?.owner ?? storefront.owner },
      { path: "apps/admin/src/main.tsx", workspaceId: admin.workspaceId,
        owner: admin.units[0]?.owner ?? admin.owner },
      { path: "apps/storefront/README.md", workspaceId: storefront.workspaceId, owner: storefront.owner },
    ]);
    spawn.mockImplementation(mockedLintWorker);

    const projects = [
      { path: "apps/storefront/tsconfig.json", owner: storefront.owner, workspaceId: storefront.workspaceId,
        fileNames: ["/tmp/repo/apps/storefront/src/main.tsx", "/tmp/repo/apps/storefront/tests/setup.tsx"] },
      { path: "apps/admin/tsconfig.json", owner: admin.owner, workspaceId: admin.workspaceId,
        fileNames: ["/tmp/repo/apps/admin/src/main.tsx"] },
    ];
    const input: Parameters<typeof runWorkspaceClientAnalysis>[0] = {
      root: "/tmp/repo", config, inventory, analysisScope: fullAnalysisScope(config.model), command: "lint", projects,
    };
    const result = await runWorkspaceClientAnalysis(input);
    const payload = lintWorkers[0].requests[0];

    expect(payload.files).toEqual(["/tmp/repo/apps/storefront/src/main.tsx"]);
    expect(payload.applicationId).toBe("storefront");
    expect(payload.typescriptProject).toBe("apps/storefront/tsconfig.json");
    expect(payload.config.model.applications.map(({ id }) => id).sort()).toEqual(["admin", "storefront"]);
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: storefront.owner, status: "unknown", scope: expect.objectContaining({ paths: ["apps/storefront/src/main.tsx"] }) }),
    ]));
    expect(result.execution.filter(({ owner }) => ownerHasApplicationId(owner, "storefront")).length).toBeGreaterThan(0);
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: storefront.owner, message: expect.stringContaining("src/unprojected.tsx is outside every explicit application-owned TypeScript project") }),
      expect.objectContaining({ owner: storefront.owner, message: expect.stringContaining("tests/setup.tsx is outside the declared typescript.manifest") }),
    ]));
  });

  it("keeps a declared root application scoped away from a nested application", async () => {
    const repository = repositoryModelConfig({
      apps: [
        { id: "root-ui", workspaceId: "root-ui", root: ".", units: ["orders"] },
        { id: "nested-ui", workspaceId: "nested-ui", root: "apps/nested", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    repository.workspaces["root-ui"].manifest = "package.json";
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const [rootApplication, nestedApplication] = config.model.applications;
    const eslintConfig = createConfig({ config: { ...config, root: "/tmp/repo" }, applicationId: "root-ui" });
    const inventory = { files: [
      { path: "src/app/main.tsx", workspaceId: rootApplication.workspaceId,
        owner: { ...rootApplication.owner, kind: "business-unit" } },
      { path: "apps/nested/src/app/main.tsx", workspaceId: nestedApplication.workspaceId,
        owner: { ...nestedApplication.owner, kind: "business-unit" } },
    ] };
    spawn.mockImplementation(mockedLintWorker);

    const projects = [
      { path: "tsconfig.json", owner: rootApplication.owner, workspaceId: rootApplication.workspaceId,
        fileNames: ["/tmp/repo/src/app/main.tsx"] },
      { path: "apps/nested/tsconfig.json", owner: nestedApplication.owner, workspaceId: nestedApplication.workspaceId,
        fileNames: ["/tmp/repo/apps/nested/src/app/main.tsx"] },
    ];
    const input: Parameters<typeof runWorkspaceClientAnalysis>[0] = { root: "/tmp/repo", config, inventory, command: "lint", projects };
    const result = await runWorkspaceClientAnalysis(input);
    const payload = lintWorkers.flatMap(({ requests }) => requests).find(({ applicationId }) => applicationId === "root-ui");
    if (!payload) throw new Error("Root application lint request was not sent to a worker.");

    expect(rootApplication.root).toBe(".");
    expect(rootApplication.paths).toMatchObject({ source: "src", units: "src/features", tests: "tests" });
    expect(eslintConfig.some((entry) => entry.files?.some((pattern) => pattern.includes("src")))).toBe(true);
    expect(payload.files).toEqual(["/tmp/repo/src/app/main.tsx"]);
    expect(payload.applicationId).toBe("root-ui");
    expect(payload.config.model.applications.map(({ id }) => id).sort()).toEqual(["nested-ui", "root-ui"]);
    const rootRecords = result.execution.filter(({ owner }) => owner?.applicationId === "root-ui");
    expect(rootRecords.length).toBeGreaterThan(0);
    expect(rootRecords.every(({ scope }) => scope.paths.every((file) => !file.startsWith("/")))).toBe(true);
    expect(rootRecords.every(({ scope }) => !scope.paths.some((file) => file.startsWith("apps/nested/")))).toBe(true);
    expect(result.execution.some(({ owner }) => owner?.applicationId === "nested-ui")).toBe(true);
  });

  it("fails type-locality when an owned source file is missing from the owner's project", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-type-coverage-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.rules = {
      "TYPE-001": false,
      "TYPE-003": { enabled: true, severity: "error", options: {}, exceptions: [] },
      "TYPE-004": false,
    };
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const included = "apps/storefront/src/included.ts";
    const omitted = "apps/storefront/src/omitted.ts";
    for (const file of [included, omitted]) {
      const absolute = path.join(root, file);
      fs.mkdirSync(path.dirname(absolute), { recursive: true });
      const name = file === included ? "Included" : "Omitted";
      fs.writeFileSync(absolute, `export interface ${name} { value: string; }\n`);
    }
    const tsconfigPath = "apps/storefront/tsconfig.json";
    fs.writeFileSync(path.join(root, tsconfigPath), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    const inventory = makeInventory([included, omitted].map((file) => ({ path: file,
      workspaceId: application.workspaceId, owner: application.units[0]?.owner ?? application.owner })));
    const run = (fileNames: string[]) => runWorkspaceClientAnalysis({ root, config, inventory, analysisScope: fullAnalysisScope(config.model), command: "lint", eslintArgs: ["--checks-only"],
      projects: [{ path: tsconfigPath, workspaceId: application.workspaceId, owner: application.owner,
        fileNames: fileNames.map((file: string) => path.join(root, file)) }] });

    const complete = await run([included, omitted]);
    expect(complete.errors).toEqual([]);
    expect(complete.execution.find(({ ruleId }) => ruleId === "TYPE-003"))
      .toMatchObject({ status: "completed", scope: { coverage: "observed", paths: [included, omitted] } });

    const partial = await run([included]);
    expect(partial.errors).toContainEqual(expect.objectContaining({ stage: "type-locality", message: expect.stringContaining(omitted) }));
    expect(partial.execution.find(({ ruleId }) => ruleId === "TYPE-003"))
      .toMatchObject({ status: "failed", scope: { coverage: "unknown" } });
  });

  it("matches repository-relative TypeScript manifest globs for a nested application", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-manifest-glob-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: [{ id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders"] }],
      servers: [], packages: [], unmanaged: [],
    });
    repository.tooling.typescript.manifest = ["apps/*/src/**/*.ts"];
    repository.tooling.typescript.projects = ["apps/admin/tsconfig.json"];
    repository.tooling.typescript.lintProject = null;
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const application = config.model.applications[0];
    const source = "apps/admin/src/app/main.ts";
    const sourcePath = path.join(root, source);
    fs.mkdirSync(path.dirname(sourcePath), { recursive: true });
    fs.writeFileSync(sourcePath, "export {};\n");
    const projectPath = "apps/admin/tsconfig.json";
    fs.writeFileSync(path.join(root, projectPath), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true }, include: ["src/**/*.ts"],
    }));
    const owner = { ...application.owner, kind: "business-unit" };
    const inventory = { files: [{ path: source, workspaceId: application.workspaceId, owner }] };
    spawn.mockImplementation(mockedLintWorker);

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, command: "lint", projects: [{
      path: projectPath, owner: application.owner, workspaceId: application.workspaceId, fileNames: [sourcePath],
    }] });

    expect(result.errors).toEqual([]);
    expect(result.execution.find(({ executor }) => executor.rule === "eslint")).toMatchObject({ status: "completed" });
  });

  it("reports React manifest diagnostics at repository paths for root and nested owners", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-platform-"));
    roots.push(root);
    const repository = repositoryModelConfig({
      apps: [
        { id: "root-ui", workspaceId: "root-ui", root: ".", units: ["orders"] },
        { id: "nested-ui", workspaceId: "nested-ui", root: "apps/admin", units: ["orders"] },
      ],
      servers: [], packages: [], unmanaged: [],
    });
    repository.workspaces["root-ui"].manifest = "package.json";
    repository.tooling.typescript.lintProject = null;
    repository.tooling.typescript.projects = ["tsconfig.json", "apps/admin/tsconfig.json"];
    const config = { ...repository, model: resolveRepositoryModel(repository) };
    const projectFiles = [
      { path: "tsconfig.json", source: "src/app/main.ts" },
      { path: "apps/admin/tsconfig.json", source: "apps/admin/src/app/main.ts" },
    ];
    for (const { path: projectPath, source } of projectFiles) {
      const projectFile = path.join(root, projectPath);
      fs.mkdirSync(path.dirname(projectFile), { recursive: true });
      fs.writeFileSync(projectFile, JSON.stringify({ compilerOptions: { noEmit: true }, include: [source] }));
      const sourceFile = path.join(root, source);
      fs.mkdirSync(path.dirname(sourceFile), { recursive: true });
      fs.writeFileSync(sourceFile, "export {};\n");
    }
    for (const relative of ["package.json", "apps/admin/package.json"]) {
      const filename = path.join(root, relative);
      fs.mkdirSync(path.dirname(filename), { recursive: true });
      fs.writeFileSync(filename, JSON.stringify({ name: relative, private: true }));
    }
    const inventory = { files: config.model.applications.map((application) => ({
      path: application.root === "." ? "src/app/main.ts" : `${application.root}/src/app/main.ts`,
      workspaceId: application.workspaceId,
      owner: { ...application.owner, kind: "business-unit" },
    })) };
    const projects = projectFiles.map(({ path: projectPath, source }, index) => ({
      path: projectPath,
      owner: config.model.applications[index].owner,
      workspaceId: config.model.applications[index].workspaceId,
      fileNames: [path.join(root, source)],
    }));

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, command: "repo", projects });
    const manifestFindings = result.diagnostics.filter(({ ruleId }) => ruleId === "DEPS-008")
      .map(({ location, evidence }) => ({ file: location?.file, package: evidencePackage(evidence) }))
      .filter((finding): finding is { file: string; package: string } => typeof finding.file === "string" && typeof finding.package === "string")
      .sort((left, right) => `${left.file}:${left.package}`.localeCompare(`${right.file}:${right.package}`));

    expect(manifestFindings).toEqual([
      { file: "apps/admin/package.json", package: "react" },
      { file: "apps/admin/package.json", package: "react-dom" },
      { file: "package.json", package: "react" },
      { file: "package.json", package: "react-dom" },
    ]);
    expect(result.errors).toEqual([]);
  });
});
