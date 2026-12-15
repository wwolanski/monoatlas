import { describe, expect, it } from "vitest";

import { CONSUMER_TYPESCRIPT_PACKAGE, CONSUMER_TYPESCRIPT_SPECIFIER } from "#src/features/architecture/domain/consumer-typescript.js";
import { authorOwnerArchitecture, projectRepositoryArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import { renderPackageBlueprint } from "#src/features/architecture/domain/package-blueprints.js";
import { createPortableArchitecture } from "#src/features/architecture/domain/portable-architecture.js";
import { createRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
import { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
import { createSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
import { createSeedDesign, createSeedProject } from "#src/features/seed/composition/client-seed.js";
import { createRepositorySeedProject } from "#src/features/seed/composition/repository-seed.js";
import { createServerSeedDesign, createServerSeedProject } from "#src/features/seed/composition/server-seed.js";
import { createSystemSeedProject } from "#src/features/seed/composition/system-seed.js";
import { seedJson, seedObject } from "#tests/support/seed-json.js";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Mutable<T> = { -readonly [Key in keyof T]: Mutable<T[Key]> };
function editable<T>(value: T): Mutable<T> {
  return structuredClone(value);
}

function projectedFixture(input: Parameters<typeof projectRepositoryArchitecture>[0]) {
  return projectRepositoryArchitecture(input) as FixtureConfig<"client", "api">;
}

function workspace(config: Pick<FixtureConfig<never, never>, "workspaces">, id: string, root: string) {
  config.workspaces[id] = { root, manifest: root + "/package.json" };
}

describe("repository design seed project", () => {
  it.each([false, true])("seeds only the declared server workflow with starters=%s", (starters) => {
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
    const project = createServerSeedProject(createServerSeedDesign({ units: ["orders", "billing"], starters,
      modules: { orders: { portsAndAdapters: true, portable }, billing: { portsAndAdapters: false } } }));
    const entries = new Map(project.entries.map((entry) => [entry.path, entry]));
    expect(entries.get("server/src/modules/orders/application/state/workflows")?.kind).toBe("directory");
    expect(entries.has("server/src/modules/billing/application/state/workflows")).toBe(false);
    const dependencies = seedJson(entries.get("server/package.json")!.content, "dependencies");
    expect(dependencies).toHaveProperty("xstate");
    expect(dependencies).not.toHaveProperty("@xstate/react");
    expect(project.architecture.modules.orders.portable).toEqual(portable);
  });

  it("retains a portable workflow in the full system server", () => {
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
    const project = createSystemSeedProject(createSystemSeedDesign({
      modules: { notes: { storage: "memory", portsAndAdapters: true, portable } },
    }));
    const entries = new Map(project.entries.map((entry) => [entry.path, entry]));
    expect(entries.get("apps/api/src/modules/notes/application/state/workflows")?.kind).toBe("directory");
    expect(seedJson(entries.get("apps/api/package.json")!.content, "dependencies")).toHaveProperty("xstate");
  });

  it("declares React as a package peer only for explicitly selected React sources", () => {
    const portable = createPortableArchitecture({ react: true }, {}, ["src/widgets"]);
    const generated = renderPackageBlueprint({ name: "@example/widgets", blueprint: "browser", distribution: "source", examples: false,
      policy: { enabled: true, layout: "flat", portable } });
    const manifest = generated.files.find(({ path }) => path === "package.json")!.contents;
    expect(seedJson(manifest, "peerDependencies")).toEqual({ react: expect.any(String) });
  });

  it("round trips a complete portable package choice without emitting inactive layer directories", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "workflows", workspaceId: "workflows", root: "packages/workflows", name: "@example/workflows", capabilities: ["browser", "node"] },
    ], unmanaged: [] });
    const portable = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" }, ["src/workflows"]);
    const generated = renderPackageBlueprint({ name: "@example/workflows", blueprint: "pure", distribution: "source", examples: false,
      policy: { ...config.packages.workflows.policy, sourceEntrypoints: ["src/index.ts"], portable } });
    config.packages.workflows.contract = editable(generated.contract);
    config.packages.workflows.capabilities = generated.capabilities;
    config.packages.workflows.policy = editable(generated.policy);
    const project = createRepositorySeedProject(createRepositoryDesign(config));
    const entries = new Map(project.entries.map((entry) => [entry.path, entry]));
    expect(project.config.packages.workflows.architecture.decisions.portable).toEqual(portable);
    expect(seedJson(entries.get(".monoatlas/config.yaml")!.content, "packages", "workflows", "architecture", "decisions", "portable")).toEqual(portable);
    expect(seedJson(entries.get("packages/workflows/package.json")!.content, "dependencies")).toEqual({ xstate: expect.any(String) });
    expect(seedJson(entries.get("packages/workflows/package.json")!.content, "dependencies")).not.toHaveProperty("@xstate/react");
    expect([...entries.keys()].some((path) => path.includes("src/workflows"))).toBe(false);
  });

  it("renders opt-in package example modules from persisted scaffolding choices", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] },
      { id: "core", workspaceId: "core", root: "packages/core", name: "@example/core", capabilities: ["browser", "node"] },
    ], unmanaged: [] });
    for (const [id, blueprint] of [["contracts", "contracts"], ["core", "pure"]] as const) {
      const generated = renderPackageBlueprint({ name: config.packages[id].name, blueprint,
        distribution: "publishable", examples: true });
      config.packages[id].contract = editable(generated.contract);
      config.packages[id].capabilities = generated.capabilities;
      config.packages[id].policy = editable(generated.policy);
      config.packages[id].scaffolding = { examples: true };
    }

    const design = createRepositoryDesign(config);
    const first = createRepositorySeedProject(design);
    const entries = new Map(first.entries.map((entry) => [entry.path, entry]));

    expect(entries.get("packages/core/src/index.ts")).toMatchObject({
      contentKind: "base", content: expect.stringContaining('export { calculateLineTotal } from "./money/line-total.js";'),
    });
    expect(entries.get("packages/core/src/money/line-total.ts")).toMatchObject({
      contentKind: "example", content: expect.stringContaining("Number.isSafeInteger"),
    });
    expect(entries.get("packages/contracts/src/contracts/product.ts")).toMatchObject({
      contentKind: "example", content: expect.stringContaining("interface Product"),
    });
    expect(entries.get("packages/contracts/package.json")!.contentKind).toBe("structural");
    expect(first.config.packages.core.scaffolding).toEqual({ examples: true });
    expect(createRepositorySeedProject(createRepositoryDesign(first.config))).toEqual(first);
  });

  it("composes multiple clients, servers, and explicit package blueprints deterministically", () => {
    const config = repositoryModelConfig({
      apps: [
        { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
        { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["billing"] },
      ],
      servers: [
        { id: "api", workspaceId: "api", root: "services/api", units: ["orders"] },
        { id: "worker", workspaceId: "worker", root: "services/worker", units: ["jobs"] },
      ],
      packages: [],
      unmanaged: [],
    });
    const blueprint = renderPackageBlueprint({
      name: "@example/contracts", blueprint: "contracts", distribution: "publishable", examples: false,
    });
    workspace(config, "contracts", "packages/contracts");
    config.packages.contracts = { workspaceId: "contracts", name: "@example/contracts", capabilities: blueprint.capabilities,
      contract: editable(blueprint.contract), policy: editable(blueprint.policy) };
    config.applications.storefront.rules = {
      "TYPECHECK-001": { enabled: false, severity: "warning", options: {}, exceptions: ["apps/storefront/src/generated/**"] },
    };
    Object.assign(config.packages.contracts.policy, {
      enabled: false, allowedDependencies: ["@example/shared"], enforcePublicImports: false,
    });

    const design = createRepositoryDesign(config);
    const first = createRepositorySeedProject(design);
    const second = createRepositorySeedProject(design);
    const byPath = new Map(first.entries.map((entry) => [entry.path, entry]));
    expect(second).toEqual(first);
    expect(new Set(first.entries.map((entry) => entry.path)).size).toBe(first.entries.length);
    expect(first.architecture).toEqual({ profile: "repository-model" });
    expect(first.config).toEqual(createRepositoryDesign(config).config);
    expect(seedJson(byPath.get("package.json")!.content)).toMatchObject({
      overrides: { [CONSUMER_TYPESCRIPT_PACKAGE]: CONSUMER_TYPESCRIPT_SPECIFIER },
    });
    expect(seedJson(byPath.get("package.json")!.content)).not.toHaveProperty("devDependencies");
    expect(seedJson(byPath.get("package.json")!.content, "scripts").check).toBe("matlas check");
    expect(byPath.get(".monoatlas/AGENTS.md")?.content).toContain("<!-- monoatlas:generated-testing-guide:start -->");
    expect(seedJson(byPath.get(".monoatlas/config.yaml")!.content)).toEqual(first.config);
    expect(first.entries.filter(({ path }) => path.endsWith(".monoatlas/AGENTS.md")).map(({ path }) => path))
      .toEqual([".monoatlas/AGENTS.md"]);
    expect(byPath.has("apps/storefront/src/app/main.ts")).toBe(true);
    expect(byPath.has("apps/admin/src/app/main.ts")).toBe(true);
    expect(byPath.has("services/api/src/app/bootstrap/main.ts")).toBe(true);
    expect(byPath.has("services/worker/src/app/bootstrap/main.ts")).toBe(true);
    expect(byPath.has("packages/contracts/src/index.ts")).toBe(true);
    expect(byPath.has("client/src/app/main.ts")).toBe(false);
    expect(seedJson(byPath.get("package.json")!.content).workspaces).toEqual([
      "apps/admin", "apps/storefront", "packages/contracts", "services/api", "services/worker",
    ]);
    expect(byPath.get("apps/storefront/src/app/main.ts")!.repositoryOwners).toContainEqual({
      kind: "application", id: "storefront", workspaceId: "storefront",
    });
    expect(seedJson(byPath.get(".monoatlas/config.yaml")!.content, "applications", "storefront").rules).toEqual(config.applications.storefront.rules);
    expect(seedJson(byPath.get(".monoatlas/config.yaml")!.content, "packages", "contracts").architecture)
      .toEqual(createRepositoryDesign(config).config.packages.contracts.architecture);
    for (const entry of first.entries.filter((item) => item.kind === "file")) {
      expect(entry.contentFingerprint).toEqual(expect.any(String));
      expect(entry.contentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("emits the one-app seed directly as the current repository model", () => {
    const singleApp = createSeedProject(createSeedDesign());
    const source = seedJson(singleApp.entries.find((entry) => entry.path === ".monoatlas/config.yaml")!.content);
    expect(source).not.toHaveProperty("configVersion");
    expect(source).toMatchObject({ catalogVersion: 1,
      workspaces: { client: { root: "client", manifest: "client/package.json" } },
      applications: { client: { workspaceId: "client", profile: { id: "react-client", version: 1 }, architecture: { features: { example: expect.any(Object) } } } },
      packages: {}, unmanaged: {},
    });
    expect(seedObject(source, "applications", "client")).not.toHaveProperty("units");
    expect(seedObject(source, "applications", "client").scaffolding).toEqual({ version: 1,
      selection: { starters: true, excluded: [], examples: [] }, runtime: "react-vite" });

    const seed = createRepositorySeedProject(createRepositoryDesign(source));
    const byPath = new Map(seed.entries.map((entry) => [entry.path, entry]));
    expect(seed.config.applications.client.scaffolding).toEqual(seedObject(source, "applications", "client").scaffolding);
    expect(byPath.has("client/src/app/main.ts")).toBe(true);
    expect(seedJson(byPath.get("client/package.json")!.content, "scripts").build).toBe("tsc --noEmit && vite build");
    const rootTypes = seedJson(byPath.get("tsconfig.json")!.content);
    expect(rootTypes.compilerOptions).toMatchObject({ module: "NodeNext", moduleResolution: "NodeNext", jsx: "react-jsx" });
    expect(rootTypes.include).toContain("client/**/*.tsx");
    expect(seedJson(byPath.get(".monoatlas/tsconfig.eslint.json")!.content).extends).toBe("../tsconfig.json");

    const withoutStarters = structuredClone(source);
    seedObject(withoutStarters, "applications", "client", "scaffolding", "selection").starters = false;
    const selected = createRepositorySeedProject(createRepositoryDesign(withoutStarters));
    const selectedEntries = new Map(selected.entries.map((entry) => [entry.path, entry]));
    expect(selected.config.applications.client.scaffolding).toMatchObject({ selection: { starters: false } });
    expect(selectedEntries.get("client/src/shared/ui/styles/globals.css")!.content).not.toMatch(/@import/);
  });

  it("rejects only package source-layout fields the selected renderer cannot emit", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] },
    ], unmanaged: [] });
    const blueprint = renderPackageBlueprint({ name: "@example/contracts", blueprint: "contracts", distribution: "publishable", examples: false });
    config.packages.contracts.contract = editable(blueprint.contract);
    config.packages.contracts.policy.sourceEntrypoints = ["src/public.ts"];
    expect(() => createRepositorySeedProject(createRepositoryDesign(config))).toThrow(/architecture\.decisions\.source-entrypoints.*source layout conflicts/i);
  });

  it("projects independent server module boundaries and the declared Fastify runtime", () => {
    const source = createServerSeedProject(createServerSeedDesign({ units: ["billing", "jobs"], example: true, registration: "autoload" }));
    const config = projectedFixture(createRepositoryDesign(seedJson(source.entries.find(({ path }) => path === ".monoatlas/config.yaml")?.content)).config);
    config.applications.api.architecture.modules.billing.portsAndAdapters = false;
    delete config.applications.api.architecture.modules.billing.portsAndAdaptersLayout;
    const project = createRepositorySeedProject(createRepositoryDesign(config));
    const files = new Map(project.entries.map((entry) => [entry.path, entry]));
    expect(files.has("server/src/modules/jobs/application/ports")).toBe(true);
    expect(files.has("server/src/modules/billing/application/ports")).toBe(false);
    expect(files.get("server/src/modules/billing/infrastructure/in-memory-example-repository-adapter.ts")!.content).toContain('from "../application/example-repository-port.ts"');
    expect(files.get("server/src/modules/billing/composition/fastify-plugin.ts")!.content).toContain('from "../infrastructure/in-memory-example-repository-adapter.ts"');
    expect(files.get("server/src/app/assembly/index.ts")!.content).toContain("@fastify/autoload");
    expect(seedJson(files.get(".monoatlas/config.yaml")!.content)).toEqual(project.config);
  });

  it("round-trips an edited Notes system, runtime plugins, rule controls and mixed module boundaries", () => {
    const defaults = createSystemSeedDesign();
    const direct = createSystemSeedProject(createSystemSeedDesign({
      applications: {
        api: { architecture: {
          fastify: { options: { ...projectSystemSeedDesign(defaults).applications.api.architecture.fastify.options, cors: {
            origin: { env: "CORS_ORIGIN" }, credentials: false, rejectInvalidOrigin: true,
          }, jwt: { secretEnv: "JWT_SECRET" }, rateLimit: { max: 100, timeWindowMs: 60_000 }, helmet: true } },
          logging: { requests: true, redact: ["*.token", "*.secret"] },
        } },
        client: { transport: { api: "api", mode: "cors" } },
      },
      modules: { notes: { portsAndAdapters: true, storage: "postgres" }, billing: { portsAndAdapters: false, storage: "memory" } },
    }));
    const config = projectedFixture(direct.config);
    const project = () => createRepositorySeedProject(createRepositoryDesign(config));
    const original = project();
    for (const [i, entry] of original.entries.entries()) expect(entry.content).toBe(direct.entries[i].content);
    const edit = (enabled: boolean) => {
      config.applications.api.architecture.modules.notes.portsAndAdapters = enabled;
      if (!enabled) delete config.applications.api.architecture.modules.notes.portsAndAdaptersLayout;
      else config.applications.api.architecture.modules.notes.portsAndAdaptersLayout = "flat";
    };
    edit(false);
    const edited = project();
    expect(edited.fingerprint).not.toBe(original.fingerprint);
    const files = new Map(edited.entries.map((entry) => [entry.path, entry]));
    expect(files.has("apps/api/src/modules/notes/infrastructure/adapters")).toBe(false);
    expect(files.get("apps/api/src/modules/notes/infrastructure/postgres-notes-repository-adapter.ts")!.content).toContain('from "../application/notes-repository-port.ts"');
    expect(files.get("apps/api/src/app/assembly/build-app.ts")!.content).toContain('from "../../modules/billing/register-http.ts"');
    expect(seedJson(files.get("apps/api/package.json")!.content).dependencies).toHaveProperty("@fastify/rate-limit");
    edit(true);
    expect(project().fingerprint).toBe(original.fingerprint);

    config.applications.client.architecture.features.notes.extensions["ports-and-adapters"] = true;
    config.applications.client.architecture.features.notes.decisions["ports-and-adapters-layout"] = "flat";
    config.applications.client.architecture.decisions["http-client"] = "shared";
    config.applications.api.rules = { "TYPECHECK-001": { enabled: false, severity: "warning", exceptions: [], options: {} } };
    const clientFiles = new Map(project().entries.map((entry) => [entry.path, entry]));
    expect(clientFiles.has("apps/client/src/features/notes/application/ports/notes-api-port.types.ts")).toBe(true);
    expect(clientFiles.get("apps/client/src/features/notes/infrastructure/adapters/notes-http-adapter.ts")!.content).toContain('from "../api/notes-request.ts"');
    expect(clientFiles.get("apps/client/src/features/notes/infrastructure/api/notes-request.ts")!.content).toContain('from "../../../../shared/http/client.ts"');
    expect(clientFiles.has("apps/client/src/shared/http/client.ts")).toBe(true);
    expect(seedJson(clientFiles.get(".monoatlas/config.yaml")!.content)).toEqual(createRepositoryDesign(config).config);
  });

  it.each([true, false])("reproduces authored Notes designs with HTTP OpenAPI exposure %s", (exposeOpenApi) => {
    const defaults = createSystemSeedDesign();
    const options = { ...projectSystemSeedDesign(defaults).applications.api.architecture.fastify.options,
      openapiExport: exposeOpenApi ? { artifact: "openapi.json" } : null,
      openapiPublication: exposeOpenApi ? { route: "/openapi.json" } : null };
    const direct = createSystemSeedProject(createSystemSeedDesign({ applications: {
      api: { architecture: { fastify: { options } } },
    } }));
    const config = projectedFixture(direct.config);
    const rendered = createRepositorySeedProject(createRepositoryDesign(config));
    const files = new Map(rendered.entries.map(({ path, content }) => [path, content]));
    expect(rendered.config).toEqual(createRepositoryDesign(config).config);
    expect(files.has("apps/api/src/scripts/export-openapi.ts")).toBe(exposeOpenApi);
    expect(files.get("apps/api/src/app/assembly/build-app.ts")!.includes('app.get("/openapi.json"')).toBe(exposeOpenApi);
  });

  it("generates opted-in background mechanisms from the same editable server declarations", () => {
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders", "inventory"] }] });
    const architecture = config.applications.api.architecture;
    architecture.fastify = { ...editable(createServerHttp(architecture)), modules: { orders: "src/modules/orders/register-http.ts" },
      entry: { file: "src/app/assembly/custom-http.ts", export: "createHttpServer" } };
    architecture.schedule = { ...editable(createServerSchedule(architecture)),
      jobs: [{ id: "expire", handler: { module: "inventory", export: "expireOrders" }, schedule: { time: "07:00", timeZone: "UTC" } }] };
    architecture.workers = { ...editable(createServerWorkers(architecture)), queues: ["orders"],
      consumers: [{ id: "process-order", queue: "orders", handler: { module: "orders", export: "processOrder" } }],
      adapter: { kind: "custom", file: "src/app/plugins/local-worker-adapter.ts", export: "createLocalWorkers" } };
    const project = createRepositorySeedProject(createRepositoryDesign(config));
    const files = new Map(project.entries.map((entry) => [entry.path, entry.content]));
    expect(project.config.applications.api.architecture).toEqual(authorOwnerArchitecture("node-server", architecture));
    expect(files.get("services/api/src/app/assembly/schedule-jobs.ts")).toMatch(/expireOrders[\s\S]*07:00[\s\S]*UTC/);
    expect(files.get("services/api/src/app/assembly/start-workers.ts")).toMatch(/processOrder[\s\S]*process-order[\s\S]*orders/);
    expect(files.get("services/api/src/modules/orders/index.ts")).toContain("processOrder");
    expect(files.get("services/api/src/modules/inventory/index.ts")).toContain("expireOrders");
    expect(files.get("services/api/src/app/plugins/local-worker-adapter.ts")).toContain("createLocalWorkers");
    expect(files.has("services/api/src/modules/orders/register-http.ts")).toBe(true);
    expect(files.has("services/api/src/modules/inventory/register-http.ts")).toBe(false);
    expect(files.get("services/api/src/app/assembly/custom-http.ts")).toContain("export { buildApp as createHttpServer }");
    expect(files.get("services/api/src/app/bootstrap/main.ts")).toContain('import { createHttpServer as buildApp } from "../assembly/custom-http.ts"');
    architecture.fastify.registration = "autoload";
    architecture.fastify.autoloadEntries = ["src/modules/orders/register-http.ts"];
    const autoload = createRepositorySeedProject(createRepositoryDesign(config));
    const registrations = autoload.entries.find(({ path }) => path === "services/api/src/app/assembly/index.ts")!.content;
    expect(registrations).toContain('"../../modules"');
    expect(registrations).not.toContain('"../plugins"');
  });

  it("adds a scheduled job and a separate worker process to the Notes system without replacing HTTP", () => {
    const config = projectedFixture(createSystemSeedProject(createSystemSeedDesign()).config);
    const architecture = config.applications.api.architecture;
    architecture.schedule = { ...editable(createServerSchedule(architecture)),
      jobs: [{ id: "archive", handler: { module: "notes", export: "archiveNotes" }, schedule: { everyMs: 120000 } }] };
    architecture.workers = { ...editable(createServerWorkers(architecture)), queues: ["exports"],
      bootstrap: { file: "src/app/bootstrap/export-worker.ts", export: "startExportWorker" },
      consumers: [{ id: "export", queue: "exports", handler: { module: "notes", export: "exportNotes" } }] };
    const project = createRepositorySeedProject(createRepositoryDesign(config));
    const files = new Map(project.entries.map((entry) => [entry.path, entry.content]));
    expect(project.config.applications.api.architecture).toEqual(authorOwnerArchitecture("node-server", architecture));
    expect(files.get("apps/api/src/app/bootstrap/main.ts")).toContain("registerScheduledJobs(scheduler)");
    expect(files.get("apps/api/src/app/bootstrap/main.ts")).not.toContain("registerWorkers(workers)");
    expect(files.get("apps/api/src/app/bootstrap/export-worker.ts")).toContain("as startExportWorker");
    expect(files.get("apps/api/src/modules/notes/index.ts")).toContain('export { runtimeHandler0 as archiveNotes }');
    expect(files.get("apps/api/src/modules/notes/index.ts")).toContain('export { runtimeHandler1 as exportNotes }');
    expect(files.get("apps/api/src/app/assembly/build-app.ts")).toContain('from "../../modules/notes/register-http.ts"');
    delete architecture.fastify;
    expect(() => createRepositoryDesign(config)).toThrow(/HTTP/);
  });

  it("reports a background bootstrap that the Notes seed cannot emit", () => {
    const config = projectedFixture(createSystemSeedProject(createSystemSeedDesign()).config);
    const architecture = config.applications.api.architecture;
    architecture.workers = editable(createServerWorkers(architecture));
    architecture.workers.bootstrap.file = "src/app/bootstrap/worker.js";
    expect(() => createRepositorySeedProject(createRepositoryDesign(config))).toThrow(/Server seed source uses \.ts/);
  });

  it("rejects stale designs, unrenderable ownership, missing package contracts, and custom system contracts", () => {
    const config = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    const design = createRepositoryDesign(config);
    expect(() => createRepositorySeedProject({ ...design, fingerprint: "stale" })).toThrow(/fingerprint|invalid-design/i);

    const dotToolPath = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    dotToolPath.tooling.tools.knip.config = ".";
    expect(() => createRepositorySeedProject(createRepositoryDesign(dotToolPath)))
      .toThrow(/entry path "\." must be a normalized repository-relative path/i);

    const unmanaged = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [
      { id: "misc", workspaceId: "misc", root: "misc", reason: "Outside the seed." },
    ] });
    expect(() => createRepositorySeedProject(createRepositoryDesign(unmanaged))).toThrow(/unmanaged\.misc.*no generator/i);

    const technical = repositoryModelConfig({ apps: [], servers: [], packages: [], unmanaged: [] });
    technical.workspaces.tools = { root: "tools", manifest: null };
    technical.technical = { tools: { workspaceId: "tools", language: "python", reason: "Repository automation." } };
    expect(() => createRepositorySeedProject(createRepositoryDesign(technical))).toThrow(/technical.tools.*no seed renderer/i);

    const packageWithoutContract = repositoryModelConfig({ apps: [], servers: [], packages: [
      { id: "domain", workspaceId: "domain", root: "packages/domain", name: "@example/domain", capabilities: ["node"] },
    ], unmanaged: [] });
    expect(() => createRepositorySeedProject(createRepositoryDesign(packageWithoutContract))).toThrow(/contract.*no safe generator/i);

    const system = editable(createSystemSeedProject(createSystemSeedDesign()).config);
    const canonical = createRepositorySeedProject(createRepositoryDesign(system));
    expect(canonical.architecture).toEqual({ profile: "full-system", version: 1 });
    system.system!.operations["create-note"].path = "/api/v1/notes/new";
    expect(() => createRepositorySeedProject(createRepositoryDesign(system))).toThrow(/system\.operations\.create-note\.path.*cannot emit/i);
  });
});
