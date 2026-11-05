import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { spawnSync } = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock("node:child_process", () => ({ spawnSync }));

import { resolveRepositoryModel } from "@repoatlas/analyzer/architecture";
import { repositoryModelConfig } from "../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { projectWorkspaceClientConfig, runWorkspaceClientAnalysis } from "../../src/composition/workspace-client-analysis.js";
import { createConfig } from "../../src/infrastructure/eslint/create-config.js";

const roots = [];

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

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
    expect(projected.configVersion).toBeUndefined();
    expect(projected.applications).toBeUndefined();
  });

  it("uses the owning nonstandard TypeScript project for native style imports", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-client-style-alias-"));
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
    const inventory = { files: [{ path: source, workspaceId: application.workspaceId,
      owner: { ...application.owner, kind: "business-unit" } }] };
    const result = await runWorkspaceClientAnalysis({ root, config, inventory, command: "repo",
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
    const inventory = { files: [
      { path: "apps/storefront/src/main.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/storefront/src/unprojected.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/storefront/tests/setup.tsx", workspaceId: storefront.workspaceId,
        owner: { ...storefront.owner, kind: "business-unit" } },
      { path: "apps/admin/src/main.tsx", workspaceId: admin.workspaceId,
        owner: { ...admin.owner, kind: "business-unit" } },
      { path: "apps/storefront/README.md", workspaceId: storefront.workspaceId, owner: storefront.owner },
    ] };
    spawnSync.mockImplementation((_command, _args, options) => {
      const input = JSON.parse(options.input);
      return { status: 0, stdout: JSON.stringify({ results: input.files.map((filePath) => ({ filePath, messages: [] })), execution: [] }), stderr: "" };
    });

    const projects = [
      { path: "apps/storefront/tsconfig.json", owner: storefront.owner, workspaceId: storefront.workspaceId,
        fileNames: ["/tmp/repo/apps/storefront/src/main.tsx", "/tmp/repo/apps/storefront/tests/setup.tsx"] },
      { path: "apps/admin/tsconfig.json", owner: admin.owner, workspaceId: admin.workspaceId,
        fileNames: ["/tmp/repo/apps/admin/src/main.tsx"] },
    ];
    const result = await runWorkspaceClientAnalysis({ root: "/tmp/repo", config, inventory, command: "lint", projects });
    const payload = JSON.parse(spawnSync.mock.calls[0][2].input);

    expect(payload.files).toEqual(["/tmp/repo/apps/storefront/src/main.tsx"]);
    expect(payload.applicationId).toBe("storefront");
    expect(payload.typescriptProject).toBe("apps/storefront/tsconfig.json");
    expect(payload.config.model.applications.map(({ id }) => id).sort()).toEqual(["admin", "storefront"]);
    expect(result.execution).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: storefront.owner, status: "unknown", scope: expect.objectContaining({ paths: ["apps/storefront/src/main.tsx"] }) }),
    ]));
    expect(result.execution.filter(({ owner }) => owner?.applicationId === "storefront").length).toBeGreaterThan(0);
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
    spawnSync.mockImplementation((_command, _args, options) => {
      const input = JSON.parse(options.input);
      return { status: 0, stdout: JSON.stringify({ results: input.files.map((filePath) => ({ filePath, messages: [] })), execution: [] }), stderr: "" };
    });

    const projects = [
      { path: "tsconfig.json", owner: rootApplication.owner, workspaceId: rootApplication.workspaceId,
        fileNames: ["/tmp/repo/src/app/main.tsx"] },
      { path: "apps/nested/tsconfig.json", owner: nestedApplication.owner, workspaceId: nestedApplication.workspaceId,
        fileNames: ["/tmp/repo/apps/nested/src/app/main.tsx"] },
    ];
    const result = await runWorkspaceClientAnalysis({ root: "/tmp/repo", config, inventory, command: "lint", projects });
    const payload = spawnSync.mock.calls.map(([, , options]) => JSON.parse(options.input))
      .find(({ applicationId }) => applicationId === "root-ui");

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
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-client-type-coverage-"));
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
    const owner = { ...application.owner, kind: "business-unit" };
    const inventory = { files: [included, omitted].map((file) => ({ path: file,
      workspaceId: application.workspaceId, owner })) };
    const run = (fileNames) => runWorkspaceClientAnalysis({ root, config, inventory, command: "lint", eslintArgs: ["--checks-only"],
      projects: [{ path: tsconfigPath, workspaceId: application.workspaceId, owner: application.owner,
        fileNames: fileNames.map((file) => path.join(root, file)) }] });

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
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-client-manifest-glob-"));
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
    spawnSync.mockImplementation((_command, _args, options) => {
      const input = JSON.parse(options.input);
      return { status: 0, stdout: JSON.stringify({
        results: input.files.map((filePath) => ({ filePath, messages: [] })), execution: [],
      }), stderr: "" };
    });

    const result = await runWorkspaceClientAnalysis({ root, config, inventory, command: "lint", projects: [{
      path: projectPath, owner: application.owner, workspaceId: application.workspaceId, fileNames: [sourcePath],
    }] });

    expect(result.errors).toEqual([]);
    expect(result.execution.find(({ executor }) => executor.rule === "eslint")).toMatchObject({ status: "completed" });
  });

  it("reports React manifest diagnostics at repository paths for root and nested owners", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-client-platform-"));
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
      .map(({ location, evidence }) => ({ file: location.file, package: evidence.package }))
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
