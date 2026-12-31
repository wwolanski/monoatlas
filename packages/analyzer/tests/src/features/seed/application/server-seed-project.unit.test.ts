import { describe, expect, it } from "vitest";

import { fastifySeedRoutes } from "#src/features/architecture/domain/fastify-config.js";
import { getDisabledHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { authorOwnerArchitecture, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { normalizeServerSeedDesign } from "#src/features/architecture/domain/server-seed.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { effectiveSeedConfiguration } from "#tests/support/seed-json.js";
import { createServerSeedDesign, createServerSeedProject, validateRepositoryModelConfig } from "@monoatlas/analyzer/architecture";

type ServerProject = ReturnType<typeof createServerSeedProject>;
const fileAt = (project: ServerProject, path: string) => project.entries.find((entry) => entry.kind === "file" && entry.path === path);
function contentAt(project: ServerProject, path: string) {
  const content = fileAt(project, path)?.content;
  if (content === undefined) throw new Error(`Missing generated file ${path}`);
  return content;
}

describe("server seed project renderer", () => {
  it("renders a complete technical default project with a stable contract", () => {
    const design = createServerSeedDesign();
    const project = createServerSeedProject(design);

    expect(project.apiVersion).toBe("monoatlas.seed-project/v1");
    expect(project.design).toEqual(design);
    expect(project.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(project.entries).toContainEqual(expect.objectContaining({ kind: "directory", path: "server", technical: true }));
    expect(project.entries.every((entry) => entry.technical && entry.reason?.message)).toBe(true);
    expect(contentAt(project, ".monoatlas/AGENTS.md")).toContain("npm exec --no -- matlas check");
    expect(contentAt(project, ".monoatlas/AGENTS.md")).toContain("<!-- monoatlas:generated-testing-guide:start -->");
    expect(contentAt(project, ".monoatlas/AGENTS.md")).toContain("api-integration");
    expect(contentAt(project, ".gitignore")).toContain("# Keep source ports and adapters in the CodeGraph index.\n!**/application/ports/out/\n!**/infrastructure/adapters/out/");
    const rootManifest = parseFixtureJson(contentAt(project, "package.json"));
    const serverManifest = parseFixtureJson(contentAt(project, "server/package.json"));
    const baseTsconfig = parseFixtureJson(contentAt(project, "server/tsconfig.json"));
    const buildTsconfig = parseFixtureJson(contentAt(project, "server/tsconfig.build.json"));
    const config = effectiveSeedConfiguration(project.entries);
    expect(config).not.toHaveProperty("configVersion");
    expect(config.catalogVersion).toBe(1);
    expect(validateRepositoryModelConfig(config)).toEqual([]);
    expect(project.design.architecture.modules).toEqual({});
    expect(project.design.architecture).not.toHaveProperty("units");
    expect(objectAt(config, "applications", "api")).not.toHaveProperty("units");
    expect(objectAt(rootManifest, "scripts").knip).toBe("knip --config .monoatlas/knip.json");
    expect(objectAt(rootManifest, "scripts")).toMatchObject({
      check: "matlas check",
      "tests:run": "matlas tests run --gate generated-primary",
      "tests:verify": "matlas tests verify --gate generated-primary",
    });
    expect(contentAt(project, ".github/workflows/verify.yml")).toContain("MONOATLAS_CI_TEST_WORKERS: 1");
    expect(contentAt(project, ".github/workflows/verify.yml")).toContain("npm run tests:verify");
    expect(objectAt(rootManifest, "devDependencies").knip).toBe("6.44.0");
    expect(objectAt(rootManifest, "engines").node).toBe(">=24.22.1 <25 || >=26.12.1 <27");
    expect(contentAt(project, "server/.node-version")).toBe("24.22.1\n");
    expect(objectAt(serverManifest, "dependencies").fastify).toBe("5.12.7");
    expect(objectAt(serverManifest, "devDependencies")["@fastify/type-provider-json-schema-to-ts"]).toBe("5.0.1");
    expect(objectAt(serverManifest, "devDependencies")["@types/node"]).toBe("24.19.2");
    expect(objectAt(serverManifest, "devDependencies")["@typescript/native"]).toBe("npm:typescript@7.0.2");
    expect(serverManifest.exports).toEqual({
      ".": "./dist/src/app/assembly/build-app.js",
      "./bootstrap": "./dist/src/app/bootstrap/main.js",
    });
    expect(objectAt(serverManifest, "scripts").start).toContain("dist/src/app/bootstrap/main.js");
    expect(baseTsconfig.compilerOptions).toMatchObject({ rootDir: ".", outDir: "dist", noEmit: true,
      allowImportingTsExtensions: true, rewriteRelativeImportExtensions: true });
    expect(objectAt(buildTsconfig, "compilerOptions")).toMatchObject({ outDir: "dist", noEmit: false });
    expect(objectAt(buildTsconfig, "compilerOptions").rootDir).toBeUndefined();
    expect(objectAt(config, "applications", "api").testing).toEqual({ runner: "node-test", environment: "node", files: ["tests/**/*.integration.test.ts"] });
    expect(config.testingSystem).toMatchObject({ convention: "owner-mirror/v1",
      apiVersion: "monoatlas.testing-system/v3",
      owners: [expect.objectContaining({ owner: "application:api", sourceRoots: ["src"], testRoot: "tests", management: "managed" })],
      suites: [expect.objectContaining({ id: "api-integration", owner: "application:api", kind: "integration", runner: "node-test",
        runnerVersion: "24.22.1", files: { include: ["server/tests/**/*.integration.test.ts"], exclude: [] },
        executionPolicy: { environmentProof: "none", maxWorkers: 1, maxConcurrency: null, budget: null },
        variants: expect.arrayContaining([expect.objectContaining({ id: "default", required: true })]) })],
      gates: [expect.objectContaining({ id: "generated-primary", requiredSuites: [{ suite: "api-integration", variants: ["default"] }] })],
    });
    expect(objectAt(serverManifest, "scripts").test).toContain('--test "tests/**/*.integration.test.ts"');
    const runtimeTest = contentAt(project, "server/tests/integration/server-runtime.integration.test.ts");
    expect(runtimeTest).toContain("@scenario-id server-runtime-api");
    expect(runtimeTest).toContain("@targets application:api");
    expect(runtimeTest).toContain('from "../../src/app/assembly/build-app.ts"');
    expect(objectAt(config, "applications", "api").scaffolding).toBeNull();
    expect(contentAt(project, "server/src/app/assembly/build-app.ts")).toContain("export function buildApp");
    expect(contentAt(project, "server/src/app/bootstrap/main.ts")).toContain("process.once(\"SIGTERM\"");
    expect(contentAt(project, "server/src/app/plugins/health.ts")).toContain('typedApp.get("/health"');
    expect(fileAt(project, "server/src/app/plugins/example.ts")).toBeUndefined();
  });

  it("honors explicit null runtime overrides for optional server extensions", () => {
    const project = createServerSeedProject(createServerSeedDesign(), {
      fastify: null,
      schedule: null,
      workers: null,
    });

    expect(project.architecture).not.toHaveProperty("fastify");
    expect(project.architecture).not.toHaveProperty("schedule");
    expect(project.architecture).not.toHaveProperty("workers");
  });

  it("rejects v2 HTTP routes without a matching server seed template", () => {
    const base = createServerSeedDesign({ units: ["orders"] });
    const architecture = { ...projectOwnerArchitecture("node-server", base.architecture).architecture };
    const fastify = architecture.fastify!;
    const routes = fastify.routes.filter(({ method }) => method !== "HEAD");
    routes.push({ file: "src/modules/orders/presentation/http/custom.ts", kind: "business", method: "GET", url: "/custom",
      body: false, query: false, success: [{ status: 200, contentType: "application/json" }], errors: [] });
    architecture.fastify = { ...fastify, routes: fastifySeedRoutes(routes) };
    const design = createServerSeedDesign({
      apiVersion: "monoatlas.server-seed-design/v2",
      applicationId: base.applicationId,
      root: base.root,
      starters: base.starters,
      example: false,
      exposeHeadRoutes: base.exposeHeadRoutes,
      architecture: authorOwnerArchitecture("node-server", architecture),
    });

    expect(() => createServerSeedProject(design)).toThrow(/no implementation template for GET \/custom/);
  });

  it("keeps declared units registered when optional layer directories are disabled", () => {
    const project = createServerSeedProject(createServerSeedDesign({ units: ["orders"], starters: false }));
    const config = effectiveSeedConfiguration(project.entries);
    const unitFacade = "server/src/modules/orders/index.ts";

    expect(fileAt(project, unitFacade)).toBeDefined();
    expect(fileAt(project, "server/src/modules/orders/composition/fastify-plugin.ts")).toBeDefined();
    expect(contentAt(project, unitFacade)).toBe("export {};\n");
    expect(contentAt(project, "server/src/modules/orders/register-http.ts")).toContain("export { default }");
    expect(project.entries.some((entry) => entry.kind === "directory" && entry.path === "server/src/modules/orders/application/ports")).toBe(false);
    expect(fileAt(project, "server/src/modules/orders/domain/README.md")).toBeUndefined();
    expect(objectAt(config, "applications", "api", "architecture", "extensions", "http").modules).toEqual({
      orders: "src/modules/orders/register-http.ts",
    });
    expect(objectAt(config, "applications", "api", "architecture", "extensions", "http").entry).toEqual({
      file: "src/app/assembly/build-app.ts",
      export: "buildApp",
    });
    expect(objectAt(config, "applications", "api", "architecture", "modules", "orders", "extensions")["ports-and-adapters"]).toBe(true);
  });

  it("includes optional ports and adapters directories without placeholder layer READMEs", () => {
    const project = createServerSeedProject(createServerSeedDesign({ units: ["orders"], starters: true }));

    expect(project.entries).toContainEqual(expect.objectContaining({
      kind: "directory", path: "server/src/modules/orders/application/ports",
    }));
    expect(project.entries).toContainEqual(expect.objectContaining({
      kind: "directory", path: "server/src/modules/orders/infrastructure/adapters",
    }));
    expect(project.entries.some((entry) => entry.path.startsWith("server/src/modules/orders/") && entry.path.endsWith("/README.md"))).toBe(false);
    expect(fileAt(project, "server/README.md")).toBeDefined();
  });

  it("defaults new server designs to minimal boundaries and retains saved starter choices", () => {
    const design = createServerSeedDesign({ units: ["orders"] });
    const minimal = createServerSeedProject(design);
    const moduleRoot = "server/src/modules/orders";
    expect(design.starters).toBe(false);
    expect(createServerSeedDesign({ architecture: design.architecture }).starters).toBe(false);
    expect(fileAt(minimal, `${moduleRoot}/index.ts`)).toBeDefined();
    expect(fileAt(minimal, `${moduleRoot}/register-http.ts`)).toBeDefined();
    expect(minimal.entries.some((entry) => entry.path === `${moduleRoot}/application/ports`)).toBe(false);
    expect(minimal.entries.some((entry) => entry.path === `${moduleRoot}/infrastructure/adapters`)).toBe(false);

    const explicit = createServerSeedProject(createServerSeedDesign({ units: ["orders"], starters: true }));
    expect(explicit.design.starters).toBe(true);
    expect(explicit.entries.some((entry) => entry.path === `${moduleRoot}/application/ports`)).toBe(true);
    expect(explicit.entries.some((entry) => entry.path === `${moduleRoot}/infrastructure/adapters`)).toBe(true);

    const historical = normalizeServerSeedDesign({
      apiVersion: "monoatlas.server-seed-design/v1",
      applicationId: "api",
      root: "server",
      units: ["orders"],
      starters: true,
      example: false,
      exposeHeadRoutes: true,
      registration: "explicit",
      http: true,
      schedule: false,
      workers: false,
      httpOptions: { ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "dist/openapi.json" } },
    });
    expect(historical.starters).toBe(true);
    expect(createServerSeedProject(historical).entries.some((entry) => entry.path === `${moduleRoot}/application/ports`)).toBe(true);
    const incompleteLegacy = {
      apiVersion: "monoatlas.server-seed-design/v1", applicationId: "api", root: "server", units: ["orders"],
      example: false, exposeHeadRoutes: true, registration: "explicit", http: true, schedule: false, workers: false,
      httpOptions: { ...getDisabledHttpRuntimeOptions(), openapiExport: { artifact: "dist/openapi.json" } },
    };
    expect(() => normalizeServerSeedDesign(incompleteLegacy)).toThrow(/requires "starters"/);
  });

  it("generates both directional boundaries together and persists their module choice", () => {
    const project = createServerSeedProject(createServerSeedDesign({
      units: ["orders"],
      starters: true,
      example: true,
      modules: { orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" } },
    }));
    const config = effectiveSeedConfiguration(project.entries);
    const module = objectAt(config, "applications", "api", "architecture", "modules", "orders");

    expect(objectAt(module, "extensions")["ports-and-adapters"]).toBe(true);
    expect(objectAt(module, "decisions")["ports-and-adapters-layout"]).toBe("directional");
    expect(contentAt(project, "server/src/modules/orders/application/ports/out/example-repository-port.ts")).toContain("ExampleRepository");
    expect(contentAt(project, "server/src/modules/orders/infrastructure/adapters/out/in-memory-example-repository-adapter.ts"))
      .toContain("InMemoryExampleRepository");
    expect(project.entries.find((entry) => entry.path === "server/src/modules/orders/application/ports")?.kind).toBe("directory");
    expect(project.entries.find((entry) => entry.path === "server/src/modules/orders/infrastructure/adapters")?.kind).toBe("directory");
    expect(project.entries.find((entry) => entry.path === "server/src/modules/orders/application/ports/in")?.kind).toBe("directory");
    expect(project.entries.find((entry) => entry.path === "server/src/modules/orders/infrastructure/adapters/in")?.kind).toBe("directory");
    expect(validateRepositoryModelConfig(config)).toEqual([]);
  });

  it("keeps valid module facades for hyphenated module IDs", () => {
    const project = createServerSeedProject(createServerSeedDesign({ units: ["stock-items"], starters: false }));

    expect(contentAt(project, "server/src/modules/stock-items/index.ts")).toBe("export {};\n");
    expect(contentAt(project, "server/src/modules/stock-items/register-http.ts")).toContain("export { default }");
    expect(JSON.stringify(effectiveSeedConfiguration(project.entries))).toContain('"stock-items":"src/modules/stock-items/register-http.ts"');
  });

  it("renders the optional business example through a declared module and typed schemas", () => {
    const project = createServerSeedProject(createServerSeedDesign({
      units: ["orders", "catalog"],
      example: true,
      registration: "explicit",
    }));
    const config = effectiveSeedConfiguration(project.entries);
    const fastify = objectAt(config, "applications", "api", "architecture", "extensions", "http");

    expect(fastify.routes).toContainEqual(expect.objectContaining({
      file: "src/modules/catalog/presentation/http/example-route.ts",
      kind: "business",
      method: "POST",
      url: "/examples/:exampleId",
      body: true,
      query: true,
      success: [{ status: 201, contentType: "application/json" }],
    }));
    expect(contentAt(project, "server/src/modules/catalog/domain/example-record.ts")).toContain("ExampleRecord");
    expect(fileAt(project, "server/src/modules/catalog/domain/example-record.ts")!.contentKind).toBe("example");
    expect(fileAt(project, "server/src/modules/catalog/domain/README.md")).toBeUndefined();
    expect(fileAt(project, "server/src/modules/catalog/index.ts")!.contentKind).toBe("base");
    expect(contentAt(project, "server/src/modules/catalog/application/create-example.ts")).toContain("createExampleUseCase");
    expect(contentAt(project, "server/src/modules/catalog/application/ports/example-repository-port.ts")).toContain("interface ExampleRepository");
    expect(contentAt(project, "server/src/modules/catalog/infrastructure/adapters/in-memory-example-repository-adapter.ts")).toContain("InMemoryExampleRepository");
    expect(contentAt(project, "server/src/modules/catalog/composition/fastify-plugin.ts")).toContain("createExampleRoutePlugin");
    expect(contentAt(project, "server/src/modules/catalog/presentation/http/example-route.ts")).toContain("as const");
  });

  it("supports autoload without broadening dynamic discovery beyond declared plugins", () => {
    const project = createServerSeedProject(createServerSeedDesign({ units: ["billing"], registration: "autoload" }));
    const manifest = parseFixtureJson(contentAt(project, "server/package.json"));
    const config = effectiveSeedConfiguration(project.entries);
    const knip = parseFixtureJson(contentAt(project, ".monoatlas/knip.json"));
    const fastify = objectAt(config, "applications", "api", "architecture", "extensions", "http");

    expect(objectAt(manifest, "dependencies")["@fastify/autoload"]).toBe("6.5.1");
    expect(fastify.autoloadEntries).toEqual([
      "src/app/plugins/health.ts",
      "src/modules/*/register-http.ts",
    ]);
    expect(contentAt(project, "server/src/app/assembly/index.ts")).toContain("matchFilter");
    expect(objectAt(knip, "workspaces", "server").entry).toContain("src/app/plugins/health.ts");
    expect(objectAt(knip, "workspaces", "server").entry).toContain("src/modules/*/register-http.ts");
  });

  it("rejects unknown fields, traversal, explicit nulls, and examples without a declared module", () => {
    const importDesign = (input: unknown) => createServerSeedDesign(input as Parameters<typeof createServerSeedDesign>[0]);
    expect(() => importDesign({ surprise: true })).toThrow(/Unknown server seed options field/);
    expect(() => createServerSeedDesign({ root: "../server" })).toThrow(/traversal or reserved path segments/);
    expect(() => importDesign({ root: null })).toThrow(/normalized repository-relative path/);
    expect(() => importDesign({ units: ["orders"], example: null })).toThrow(/example must be a boolean/);
    expect(() => createServerSeedDesign({ example: true })).toThrow(/requires at least one declared unit/);
    expect(() => createServerSeedDesign({ units: ["orders"], example: true, http: false })).toThrow(/example requires HTTP/);
    expect(() => createServerSeedDesign({ units: ["orders"], modules: {
      orders: { portsAndAdapters: false, portsAndAdaptersLayout: "directional" },
    } })).toThrow(/requires portsAndAdapters to be enabled/);

    const incomplete: unknown = { ...createServerSeedDesign(), root: undefined };
    expect(() => createServerSeedProject(incomplete as Parameters<typeof createServerSeedProject>[0])).toThrow(/server seed design.root/);
  });
});
