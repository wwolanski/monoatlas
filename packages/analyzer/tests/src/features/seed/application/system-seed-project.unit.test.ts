import { describe, expect, it } from "vitest";

import { normalizeSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { createSystemSeedDesign, createSystemSeedProject, createSystemIntegrationPlan,
  validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

function httpRoutes(project: ReturnType<typeof createSystemSeedProject>) {
  const http = project.config.applications.api.architecture.extensions.http;
  if (!http || typeof http !== "object") throw new Error("Missing HTTP configuration");
  return http.routes;
}

describe("full system seed", () => {
  it("keeps full-system outbound port and adapter generation under out/ when directional mode is selected", () => {
    const design = createSystemSeedDesign();
    Object.assign(design.applications.client.architecture.features.notes.extensions, { "ports-and-adapters": true });
    Object.assign(design.applications.client.architecture.features.notes.decisions, { "ports-and-adapters-layout": "directional" });

    const project = createSystemSeedProject(design);
    const paths = project.entries.map(({ path }) => path);
    const adapterPath = "apps/client/src/features/notes/infrastructure/adapters/out/notes-http-adapter.ts";
    const testPath = "apps/client/tests/src/features/notes/infrastructure/adapters/out/notes-http-adapter.unit.test.ts";

    expect(paths).toContain("apps/client/src/features/notes/application/ports/out/notes-api-port.types.ts");
    expect(paths).toContain(adapterPath);
    expect(paths).toContain(testPath);
    expect(paths).not.toContain("apps/client/src/features/notes/application/ports/notes-api-port.types.ts");
    expect(paths).not.toContain("apps/client/src/features/notes/infrastructure/adapters/notes-http-adapter.ts");
    expect(project.entries.find(({ path }) => path === adapterPath)!.content).toContain('from "#src/features/notes/infrastructure/api/notes-request.ts"');
    expect(project.entries.find(({ path }) => path === adapterPath)!.content)
      .toContain('from "#src/features/notes/application/ports/out/notes-api-port.types.ts"');
    expect(project.entries.find(({ path }) => path === testPath)!.content)
      .toContain('from "../../../../../../src/features/notes/infrastructure/adapters/out/notes-http-adapter.ts"');
  });

  it("projects a complete repository contract with public emitted package boundaries", () => {
    const project = createSystemSeedProject(createSystemSeedDesign());
    expect(project.config).not.toHaveProperty("configVersion");
    expect(project.config.catalogVersion).toBe(1);
    const files = new Map(project.entries.filter(({ kind }) => kind === "file").map(({ path, content }) => [path, content]));
    expect(files.get(".monoatlas/AGENTS.md")).toContain("npm exec --no -- matlas check");
    expect(files.get(".monoatlas/AGENTS.md")).toContain("<!-- monoatlas:generated-testing-guide:start -->");
    expect(files.get(".monoatlas/AGENTS.md")).toContain("contracts-unit");
    expect(files.get(".monoatlas/AGENTS.md")).toContain("MONOATLAS_TEST_WORKERS");
    expect(files.get(".github/workflows/verify.yml")).toContain("MONOATLAS_CI_TEST_WORKERS: 1");
    expect(files.get(".github/workflows/verify.yml")).toContain("npm run tests:verify");
    const rootManifest = parseFixtureJson(files.get("package.json")!);
    expect(objectAt(rootManifest, "scripts")).toMatchObject({
      "tests:run": "matlas tests run --gate generated-primary",
      "tests:verify": "matlas tests verify --gate generated-primary",
    });
    expect(validateRepositoryModelConfig(project.config)).toEqual([]);
    expect(project.config.testingSystem).toMatchObject({ convention: "owner-mirror/v1",
      apiVersion: "monoatlas.testing-system/v3",
      owners: expect.arrayContaining([
        expect.objectContaining({ owner: "application:client", sourceRoots: ["src"], testRoot: "tests", management: "managed" }),
        expect.objectContaining({ owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed" }),
        expect.objectContaining({ owner: "package:contracts", sourceRoots: ["src"], testRoot: "tests", management: "managed" }),
        expect.objectContaining({ owner: "package:core", sourceRoots: ["src"], testRoot: "tests", management: "managed" }),
      ]),
      suites: expect.arrayContaining([
        expect.objectContaining({ id: "api-integration", owner: "application:api", kind: "integration", runner: "node-test",
          executionPolicy: { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null } }),
        expect.objectContaining({ id: "client-unit", owner: "application:client", kind: "unit", runner: "node-test" }),
        expect.objectContaining({ id: "contracts-unit", owner: "package:contracts", kind: "unit", runner: "node-test" }),
        expect.objectContaining({ id: "core-unit", owner: "package:core", kind: "unit", runner: "node-test" }),
      ]),
      gates: [expect.objectContaining({ id: "generated-primary", requiredSuites: expect.arrayContaining([
        { suite: "api-integration", variants: ["default"] }, { suite: "client-unit", variants: ["default"] },
        { suite: "contracts-unit", variants: ["default"] }, { suite: "core-unit", variants: ["default"] },
      ]) })],
    });
    expect(project.config.workspaces).toEqual({
      client: { root: "apps/client", manifest: "apps/client/package.json" }, api: { root: "apps/api", manifest: "apps/api/package.json" },
      contracts: { root: "packages/contracts", manifest: "packages/contracts/package.json" }, core: { root: "packages/core", manifest: "packages/core/package.json" },
    });
    expect(objectAt(project.config.tooling, "typescript").projects).toEqual([
      "packages/contracts/tsconfig.json", "packages/core/tsconfig.json", "apps/api/tsconfig.json",
      "apps/client/tsconfig.json", "tsconfig.tools.json",
    ]);
    expect(objectAt(project.config.tooling, "tools", "typecheck").projects).toContain("packages/contracts/tsconfig.tests.json");
    expect(objectAt(project.config.tooling, "typescript").manifest).toEqual(expect.arrayContaining([
      "apps/client/tests/**/*.ts", "apps/client/vite.config.ts",
    ]));
    expect(project.config.tooling.alias).toBe("#src");
    expect(files.get("packages/contracts/tests/src/v1.unit.test.ts")).toContain('void test("publishes strict');
    expect(files.get("packages/core/tests/src/index.unit.test.ts")).toContain('void test("trims surrounding');
    const manifest = parseFixtureJson(files.get("packages/contracts/package.json")!);
    expect(objectAt(manifest, "exports")["./v1"]).toEqual({ types: "./dist/v1.d.ts", import: "./dist/v1.js" });
    const apiManifest = parseFixtureJson(files.get("apps/api/package.json")!);
    expect(objectAt(apiManifest, "dependencies").pg).toBeUndefined();
    expect(objectAt(apiManifest, "dependencies")["@fastify/jwt"]).toBeUndefined();
    expect(project.design.apiVersion).toBe("monoatlas.system-seed-design/v3");
    expect(project.design.applications.api.architecture.modules.notes).toEqual({
      extensions: { "ports-and-adapters": true }, decisions: { storage: "memory", "ports-and-adapters-layout": "flat", portable: null },
    });
    expect(project.design.applications.client.architecture.features).toHaveProperty("notes");
    expect(project.design.applications.api).not.toHaveProperty("units");
    expect(project.config.applications.api).not.toHaveProperty("units");
    expect(project.config.applications.client).not.toHaveProperty("units");
    expect(project.design.applications.api.architecture.extensions.http!.decisions["openapi-export"]).toEqual({ artifact: "openapi.json" });
    expect(project.config.system).not.toHaveProperty("scaffolding");
    expect(objectAt(apiManifest, "scripts").postbuild).toBe("npm run openapi:export");
    expect(files.get(".gitignore")).toContain("/apps/api/openapi.json");
    expect(files.get(".gitignore")).toContain("# Keep source ports and adapters in the CodeGraph index.");
    expect(files.get(".gitignore")).toContain("!**/application/ports/out/");
    expect(files.get(".gitignore")).toContain("!**/infrastructure/adapters/out/");
    expect(project.config.system!.authentication.applications.api.active).toBe(false);
    expect(httpRoutes(project).some(({ url }) => url === "/openapi.json")).toBe(false);
    const defaultOptions = projectSystemSeedDesign(project.design).applications.api.architecture.fastify.options;
    const documentedDesign = createSystemSeedDesign({
      applications: {
        api: { architecture: { fastify: { options: { ...defaultOptions, openapiPublication: { route: "/openapi.json" } } } } },
      },
    });
    const documented = createSystemSeedProject(documentedDesign);
    expect(validateRepositoryModelConfig(documented.config)).toEqual([]);
    expect(httpRoutes(documented)).toContainEqual({
      file: "src/app/assembly/build-app.ts", kind: "technical", method: "GET", url: "/openapi.json",
      body: false, query: false, success: [], errors: [],
    });
    expect(project.entries.map(({ path }) => path).length).toBe(new Set(project.entries.map(({ path }) => path)).size);
    expect(createSystemSeedProject(normalizeSystemSeedDesign(JSON.parse(JSON.stringify(project.design))))).toEqual(project);
  });

  it("can omit the exporter and dependency and requires an export before serving OpenAPI", () => {
    const defaults = createSystemSeedDesign();
    const options = { applications: { api: { architecture: { fastify: { options: {
      ...projectSystemSeedDesign(defaults).applications.api.architecture.fastify.options, openapiExport: null,
    } } } } } };
    const project = createSystemSeedProject(createSystemSeedDesign(options));
    const files = new Map(project.entries.map(({ path, content }) => [path, content]));
    const manifest = parseFixtureJson(files.get("apps/api/package.json")!);
    expect(manifest.scripts).not.toHaveProperty("postbuild");
    expect(manifest.dependencies).not.toHaveProperty("@fastify/swagger");
    expect(files.has("apps/api/src/scripts/export-openapi.ts")).toBe(false);
    expect(() => createSystemSeedDesign({
      applications: {
        api: { architecture: { fastify: { options: {
          ...options.applications.api.architecture.fastify.options, openapiPublication: { route: "/openapi.json" },
        } } } },
      },
    })).toThrow(/Enable OpenAPI export/);
  });

  it("rejects incomplete or executable imported designs instead of inferring selections", () => {
    const design = createSystemSeedDesign();
    const importProject = (input: unknown) => createSystemSeedProject(input as Parameters<typeof createSystemSeedProject>[0]);
    const importDesign = (input: unknown) => createSystemSeedDesign(input as Parameters<typeof createSystemSeedDesign>[0]);
    const incomplete = { ...design, applications: { ...design.applications,
      api: { architecture: { fastify: { options: null } } } } };
    expect(() => importProject(incomplete)).toThrow(TypeError);
    expect(() => importProject({ ...design, apiVersion: "monoatlas.system-seed-design/v1" })).toThrow(/Expected/);
    expect(() => importDesign({ applications: null })).toThrow(/plain object/);
    expect(() => importDesign({ command: "install" })).toThrow(/Unknown/);
    expect(() => importDesign({ http: "cors" })).toThrow(/Unknown/);
    const executable = { ...design };
    Object.defineProperty(executable, "persistence", { enumerable: true, get() { throw new Error("must not execute"); } });
    expect(() => createSystemSeedProject(executable)).toThrow(/non-data/);
  });

  it("directs custom modules to the repository design instead of the Notes preset", () => {
    const design = structuredClone(createSystemSeedDesign());
    const modules: Record<string, unknown> = design.applications.api.architecture.modules;
    modules.sessions = modules.notes;
    delete modules.notes;
    expect(() => normalizeSystemSeedDesign(design)).toThrow(/Notes preset.*monoatlas\.repository-design\/v2/);
  });

  it("proposes integration changes with fingerprints and explicit environment work", () => {
    const before = createSystemSeedDesign();
    const beforeOptions = projectSystemSeedDesign(before).applications.api.architecture.fastify.options;
    const after = createSystemSeedDesign({
      modules: { notes: { portsAndAdapters: true, storage: "postgres" } },
      applications: {
        api: { architecture: { fastify: { options: {
          ...beforeOptions,
          cors: { origin: { value: "http://localhost:3000" }, credentials: false, rejectInvalidOrigin: false },
          jwt: { secretEnv: "JWT_SECRET" },
        } } } },
        client: { transport: { api: "api", mode: "cors" } },
      },
    });
    const plan = createSystemIntegrationPlan(before, after);
    expect(plan.status).toBe("requires-work");
    expect(plan.execution).toBe("not-run");
    const beforeFiles = new Map(createSystemSeedProject(before).entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry.content]));
    const afterFiles = new Map(createSystemSeedProject(after).entries.filter(({ kind }) => kind === "file").map((entry) => [entry.path, entry.content]));
    const configChanges = [...new Set([...beforeFiles.keys(), ...afterFiles.keys()])]
      .filter((file) => file.startsWith(".monoatlas/config") && beforeFiles.get(file) !== afterFiles.get(file)).sort();
    expect(configChanges).toContain(".monoatlas/config/applications/api.yaml");
    expect(plan.operations.filter(({ path }) => path.startsWith(".monoatlas/config")).map(({ path }) => path).sort()).toEqual(configChanges);
    expect(plan.operations).toContainEqual(expect.objectContaining({ path: "apps/api/package.json", kind: "update", beforeFingerprint: expect.any(String) }));
    expect(plan.tasks.join(" ")).toContain("JWT_SECRET");
    expect(plan.tasks.join(" ")).toContain("deployment task");
    expect(createSystemIntegrationPlan(before, before)).toMatchObject({ status: "unchanged", operations: [], tasks: [] });
  });
});
