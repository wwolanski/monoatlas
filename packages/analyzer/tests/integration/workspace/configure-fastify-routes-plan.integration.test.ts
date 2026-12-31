/*
 * @scenario-id monoatlas-analyzer-workspace-configure-fastify-routes-plan
 * @targets package:analyzer
 * @scenario Adopts only exact, reviewed Fastify route observations and preserves authored configuration through safe plan/apply.
 * @flow Seed one server application → inspect a route → plan exact adoption → verify stale source rejection → dry-run and apply the refreshed plan.
 * @expect New or changed route declarations are written through the existing YAML patch workflow; stale evidence, unknown routes, specification-owned routes and unapproved weakenings block the change.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";

import { planFastifyRoutes } from "#src/features/changes/application/plan-fastify-routes.js";
import type { PlanningServices } from "#src/features/changes/application/planning-services.types.js";
// Keep the planner and the execution with an injected verifier on the same catalog.
import { executeRepositoryChangePlan } from "#src/features/changes/composition/change-execution.js";
import { planRepositoryChange } from "#src/features/changes/composition/change-planning.js";
import type { FastifyRouteInspection, FastifyRoutePolicy } from "#src/features/changes/domain/http-public-contract.types.js";
import { makeSteps } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import { createChangePlanningOperations } from "#src/features/changes/infrastructure/workspace/change-planning-operations.js";
import { seedWorkspace } from "#src/features/seed/composition/seed-workspace.js";
import { createServerSeedDesign } from "#src/features/seed/composition/server-seed.js";
import { readMutableRepositoryConfig } from "#tests/support/read-mutable-repository-config.js";
import { version3FixtureFromSeed } from "#tests/support/seed-json.js";
import { inspectFastifyRoutes } from "@monoatlas/analyzer/http";

import type { AuthoredRepositoryConfig, AuthoredServerArchitecture } from "@monoatlas/analyzer/architecture";

const roots: string[] = [];
type Mutable<T> = T extends readonly (infer Item)[]
  ? Mutable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Mutable<T[Key]> }
    : T;
type ServerApplicationFixture = Omit<Mutable<AuthoredRepositoryConfig["applications"][string]>, "architecture" | "profile"> & {
  profile: { id: "node-server"; version: 1 };
  architecture: Mutable<AuthoredServerArchitecture>;
};
type ServerFixture = Omit<Mutable<AuthoredRepositoryConfig>, "applications"> & {
  applications: Record<string, ServerApplicationFixture>;
};

function serverFixture(source: string): ServerFixture {
  const config = readMutableRepositoryConfig<ServerFixture>(source);
  const application = config.applications.api;
  if (!application || application.profile.id !== "node-server" || application.architecture.profile !== "module-layered") {
    throw new TypeError("Expected the fixture's node-server application.");
  }
  return config;
}

function serverHttp(architecture: Mutable<AuthoredServerArchitecture>) {
  const http = architecture.extensions.http;
  if (!http || typeof http !== "object") throw new TypeError("Expected the fixture's Fastify extension.");
  return http;
}
function parseServerApplication(source: string): ServerApplicationFixture {
  const parsed: unknown = parse(source);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new TypeError("Expected an authored server application.");
  const value = parsed as Record<string, unknown>;
  const architecture = value.architecture;
  if (!architecture || typeof architecture !== "object" || Array.isArray(architecture) ||
      (architecture as Record<string, unknown>).profile !== "module-layered") {
    throw new TypeError("Expected a module-layered server application.");
  }
  return parsed as ServerApplicationFixture;
}
const inspectionFingerprint = `sha256:${"a".repeat(64)}`;

function unexpectedService(): never {
  throw new Error("Route planning should not invoke unrelated seed or architecture services.");
}

function routePlanningOperations() {
  return {
    ...createChangePlanningOperations(),
    createServerSeedProject: unexpectedService,
    collectTestingInventory: unexpectedService,
    getArchitectureSeedPlan: unexpectedService,
    compareArchitectureContracts: unexpectedService,
  };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-route-plan-"));
  roots.push(root);
  seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "server", units: ["orders"] }) });
  const configPath = path.join(root, ".monoatlas/config.yaml");
  const application = serverFixture(stringify(version3FixtureFromSeed(root)));
  const http = serverHttp(application.applications.api.architecture);
  http.routes = [];
  http.modules = { orders: "src/modules/orders/register-http.ts" };
  fs.writeFileSync(configPath, stringify(application));
  const operations = {
    ...routePlanningOperations(),
    observePlanSelection: () => ({ digest: inspectionFingerprint, currentDigest: inspectionFingerprint, currentStatus: "test", status: "test", ruleFiles: [], indexPaths: [], limitations: [], targets: [] }),
    catalogFingerprint: () => inspectionFingerprint,
    resolveConfigurationChoices: () => ({ obligations: [] }),
    inspectFastifyRoutes: (): FastifyRouteInspection => ({
      apiVersion: "monoatlas.fastify-route-inspection/v1",
      applicationId: "api",
      routes: [],
      coveragePaths: [], inputs: [], unknown: [],
      errors: [],
      fingerprint: inspectionFingerprint,
    }),
    observeMonorepoChange: () => ({ entries: [], imports: [], consumers: [], limitations: [], verification: { commands: [] } }),
  } as ReturnType<typeof createChangePlanningOperations> & PlanningServices;
  return { root, configPath, operations };
}

const candidate: FastifyRoutePolicy = {
  method: "POST",
  url: "/api/orders",
  file: "src/modules/orders/presentation/routes.ts",
  kind: "business",
  body: true,
  query: false,
  success: [{ status: 201, contentType: "application/json" }],
  errors: [{ status: 400, contentType: "application/json" }],
};

function request(routes: { method: string; url: string; allowWeakening?: true }[] = [{ method: candidate.method, url: candidate.url }], expectedFingerprint = inspectionFingerprint) {
  return {
    root: "",
    change: {
      kind: "configure-fastify-routes" as const,
      scope: { kind: "application" as const, applicationId: "api" },
      routes,
      expectedFingerprint,
    },
  };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("configure-fastify-routes plan", () => {
  it("adopts only selected complete proposals and preserves unrelated configuration", () => {
    const { root, operations } = fixture();
    operations.inspectFastifyRoutes = () => ({
      apiVersion: "monoatlas.fastify-route-inspection/v1",
      applicationId: "api",
      routes: [{ ...request().change.routes[0], status: "new", declaration: null, observed: [], weakens: false, issues: [], proposal: candidate, source: null }],
      coveragePaths: [], inputs: [], unknown: [],
      errors: [],
      fingerprint: inspectionFingerprint,
    });

    const plan = planFastifyRoutes({ ...request(), root }, operations);

    expect(plan.status).toBe("reviewable");
    expect(plan.operations).toHaveLength(1);
    expect(plan.operations[0].kind).toBe("update-config");
    expect(plan.monorepoChange.routes).toEqual([{ method: candidate.method, url: candidate.url, status: "new", weakens: false, proposal: candidate, issues: [] }]);
    const configuration = operations.loadConfigurationFiles(root);
    const writes = operations.patchConfigurationFiles(configuration, plan.targetContract);
    expect(writes.map(({ path: file }) => file)).toEqual([".monoatlas/config.yaml"]);
    const patched = serverFixture(writes[0].contents!);
    const patchedHttp = serverHttp(patched.applications.api.architecture);
    expect(patchedHttp.routes).toEqual([candidate]);
    expect(patchedHttp.modules).toEqual({ orders: "src/modules/orders/register-http.ts" });
  });

  it("blocks stale observations, incomplete proposals and specification-owned routes", () => {
    const { root, operations } = fixture();
    const inspection = (overrides: Partial<FastifyRouteInspection> = {}): FastifyRouteInspection => ({
      apiVersion: "monoatlas.fastify-route-inspection/v1",
      applicationId: "api",
      routes: [{ ...request().change.routes[0], status: "new", declaration: null, observed: [], weakens: false, issues: [], proposal: candidate, source: null }],
      coveragePaths: [], inputs: [], unknown: [],
      errors: [],
      fingerprint: inspectionFingerprint,
      ...overrides,
    });

    operations.inspectFastifyRoutes = () => inspection({ fingerprint: `sha256:${"b".repeat(64)}` });
    expect(planFastifyRoutes({ ...request(), root }, operations).blockers.map(({ code }) => code)).toContain("route-observation-changed");

    operations.inspectFastifyRoutes = () => inspection({ routes: [{ ...inspection().routes[0], proposal: null }] });
    expect(planFastifyRoutes({ ...request(), root }, operations).blockers.map(({ code }) => code)).toContain("route-not-adoptable");

    operations.inspectFastifyRoutes = () => inspection({ routes: [{ ...inspection().routes[0], source: "openapi" }] });
    expect(planFastifyRoutes({ ...request(), root }, operations).blockers.map(({ code }) => code)).toContain("route-source-owned");

    operations.inspectFastifyRoutes = () => inspection({ routes: [{ ...inspection().routes[0], status: "changed", weakens: true }] });
    expect(planFastifyRoutes({ ...request(), root }, operations).blockers.map(({ code }) => code)).toContain("route-weakening-requires-review");
    const approvedWeakening = planFastifyRoutes({ ...request([{ ...request().change.routes[0], allowWeakening: true }]), root }, operations);
    expect(approvedWeakening.status).toBe("reviewable");
    expect(approvedWeakening.monorepoChange.routes[0]).toMatchObject({ allowWeakening: true, weakens: true });

    operations.inspectFastifyRoutes = () => inspection({ errors: [{ message: "parse-error" }] });
    expect(planFastifyRoutes({ ...request(), root }, operations).blockers.map(({ code }) => code)).toContain("route-observation-failed");
  });

  it("rejects malformed or repeated selections", () => {
    const { root, operations } = fixture();
    expect(() => planFastifyRoutes({ ...request([{ method: "post", url: candidate.url }]), root }, operations)).toThrow("uppercase HTTP method");
    expect(() => planFastifyRoutes({ ...request([request().change.routes[0], request().change.routes[0]]), root }, operations)).toThrow("more than once");
  });

  it("applies a reviewed observation through a YAML include and rejects stale source evidence", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-route-apply-"));
    roots.push(root);
    seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "server", units: [] }) });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = serverFixture(stringify(version3FixtureFromSeed(root)));
    serverHttp(config.applications.api.architecture).routes = [];
    const app = config.applications.api;
    const otherApplications = Object.fromEntries(Object.entries(config.applications).filter(([id]) => id !== "api"));
    const configWithInclude = { ...config, applications: { ...otherApplications, api: "__FASTIFY_INCLUDE__" } };
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    fs.writeFileSync(path.join(root, ".monoatlas/config/api.yaml"), `# Keep this authored fragment.\n${stringify(app)}`);
    fs.writeFileSync(configPath, stringify(configWithInclude).replace("__FASTIFY_INCLUDE__", "!include config/api.yaml"));
    const entry = serverHttp(app.architecture).entry;
    const entryPath = path.join(root, "server", entry.file);
    fs.mkdirSync(path.dirname(entryPath), { recursive: true });
    fs.writeFileSync(entryPath, `import Fastify from "fastify";\nexport function ${entry.export}() { const app = Fastify(); app.get("/probe", async () => ({})); return app; }\n`);

    const inspected = inspectFastifyRoutes({ root, applicationId: "api" });
    const observed = inspected.routes.find(({ method, url }) => method === "GET" && url === "/probe");
    expect(observed).toMatchObject({ status: "new", proposal: { method: "GET", url: "/probe" } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-fastify-routes" as const,
      scope: { kind: "application" as const, applicationId: "api" }, routes: [{ method: "GET", url: "/probe" }],
      expectedFingerprint: inspected.fingerprint } });
    expect(plan.status).toBe("reviewable");
    expect(plan.monorepoChange!.inspectionInputs).toContainEqual(expect.objectContaining({
      path: `server/${entry.file}`, fingerprint: expect.stringMatching(/^sha256:[a-f0-9]{64}$/),
    }));
    expect(plan.preconditions).toContainEqual(expect.objectContaining({ path: `server/${entry.file}`, kind: "file" }));

    fs.appendFileSync(entryPath, "// source changed after review\n");
    expect(() => makeSteps(root, plan)).toThrow("Fastify route evidence changed before writing");
    const stale = await executeRepositoryChangePlan({ root, plan, dryRun: true });
    expect(stale.ok).toBe(false);
    expect(stale.issues.some(({ code }) => code === "files-changed" || code === "plan-outdated")).toBe(true);
    expect(fs.readFileSync(path.join(root, ".monoatlas/config/api.yaml"), "utf8")).toContain("# Keep this authored fragment.");
    const refreshedInspection = inspectFastifyRoutes({ root, applicationId: "api" });
    const refreshed = planRepositoryChange({ root, change: { ...plan.change, expectedFingerprint: refreshedInspection.fingerprint } });
    const dryRun = await executeRepositoryChangePlan({ root, plan: refreshed, dryRun: true });
    expect(dryRun).toMatchObject({ ok: true, status: "dry-run" });
    const applied = await executeRepositoryChangePlan({ root, plan: refreshed, verify: () => Promise.resolve({ ok: true, diagnostics: [], errors: [] }) });
    expect(applied.status).toBe("completed");
    const fragment = fs.readFileSync(path.join(root, ".monoatlas/config/api.yaml"), "utf8");
    expect(fragment).toContain("# Keep this authored fragment.");
    expect(serverHttp(parseServerApplication(fragment).architecture).routes).toEqual([observed!.proposal]);
    expect(fs.readFileSync(configPath, "utf8")).toContain("!include config/api.yaml");
  });

  it("keeps new manual routes before imported OpenAPI routes in a single-file configuration", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-fastify-route-openapi-"));
    roots.push(root);
    seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "server", units: [] }) });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = serverFixture(stringify(version3FixtureFromSeed(root)));
    const http = serverHttp(config.applications.api.architecture);
    http.routes = [];
    http.decisions["openapi-import"] = { file: "openapi/api.yaml", prefix: "", operations: [
      { method: "GET", url: "/orders", file: "src/app/plugins/openapi.ts", kind: "technical" },
    ] };
    fs.writeFileSync(configPath, stringify(config));
    const entry = http.entry;
    const entryPath = path.join(root, "server", entry.file);
    fs.mkdirSync(path.dirname(entryPath), { recursive: true });
    fs.writeFileSync(entryPath, `import Fastify from "fastify";\nexport function ${entry.export}() { const app = Fastify(); app.get("/probe", async () => ({})); return app; }\n`);
    const specPath = path.join(root, "server/openapi/api.yaml");
    fs.mkdirSync(path.dirname(specPath), { recursive: true });
    fs.writeFileSync(specPath, JSON.stringify({ openapi: "3.1.1", info: { title: "API", version: "1" },
      paths: { "/orders": { get: { responses: { "200": { description: "OK", content: {
        "application/json": { schema: { type: "object" } },
      } } } } } } }));

    const inspected = inspectFastifyRoutes({ root, applicationId: "api" });
    expect(inspected.routes.find(({ url }) => url === "/orders")).toMatchObject({ source: "openapi" });
    const plan = planRepositoryChange({ root, change: { kind: "configure-fastify-routes" as const,
      scope: { kind: "application" as const, applicationId: "api" }, routes: [{ method: "GET", url: "/probe" }],
      expectedFingerprint: inspected.fingerprint } });
    expect(plan.status).toBe("reviewable");
    expect((plan.targetContract.applications.api.architecture as { extensions: { http: { routes: readonly FastifyRoutePolicy[] } } }).extensions.http.routes.map(({ url }: { url: string }) => url))
      .toEqual(["/probe"]);
    expect(plan.operations.find(({ kind }) => kind === "update-config")!.configurationFiles)
      .toEqual([expect.objectContaining({ path: ".monoatlas/config.yaml" })]);
    const specBytes = fs.readFileSync(specPath);
    fs.appendFileSync(specPath, "\n");
    const staleSpec = await executeRepositoryChangePlan({ root, plan, dryRun: true });
    expect(staleSpec.ok).toBe(false);
    expect(staleSpec.issues.some(({ code }) => code === "files-changed" || code === "plan-outdated")).toBe(true);
    fs.writeFileSync(specPath, specBytes);
    const patched = await executeRepositoryChangePlan({ root, plan, dryRun: true });
    if (!patched.ok) throw new Error(JSON.stringify(patched, null, 2));
    expect(patched).toMatchObject({ ok: true, status: "dry-run" });
    const applied = await executeRepositoryChangePlan({ root, plan,
      verify: () => Promise.resolve({ ok: true, diagnostics: [], errors: [] }) });
    expect(applied).toMatchObject({ ok: true, status: "completed" });
    const written = serverFixture(fs.readFileSync(configPath, "utf8"));
    expect(serverHttp(written.applications.api.architecture).routes.map(({ url }) => url)).toEqual(["/probe"]);
    expect(JSON.stringify(written)).not.toContain("openapiEvidence");
    const packagePlan = planRepositoryChange({ root, change: { kind: "add-package", packageId: "money", workspaceId: "money",
      name: "@example/money", root: "packages/money", blueprint: "pure", distribution: "source", examples: false, consumers: [] } });
    expect(packagePlan.operations.find(({ kind }) => kind === "update-config")?.configurationFiles)
      .toEqual([expect.objectContaining({ path: ".monoatlas/config.yaml" })]);
  });

  it("patches the canonical owner include and rejects a changed include fingerprint before writing", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-authored-owner-plan-"));
    roots.push(root);
    seedWorkspace(root, { design: createServerSeedDesign({ applicationId: "api", root: "server", units: [] }) });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const authored = serverFixture(stringify(version3FixtureFromSeed(root)));
    expect(authored.architectureVersion).toBe(3);
    const api = authored.applications.api;
    const otherApplications = Object.fromEntries(Object.entries(authored.applications).filter(([id]) => id !== "api"));
    const authoredWithInclude = { ...authored, applications: { ...otherApplications, api: "__API_INCLUDE__" } };
    fs.mkdirSync(path.join(root, ".monoatlas/config"), { recursive: true });
    const apiPath = path.join(root, ".monoatlas/config/api.yaml");
    fs.writeFileSync(apiPath, `# Canonical API owner declaration.\n${stringify(api)}`);
    fs.writeFileSync(configPath, stringify(authoredWithInclude).replace("__API_INCLUDE__", "!include config/api.yaml"));

    const operations = {
      ...routePlanningOperations(),
      observePlanSelection: () => ({ digest: inspectionFingerprint, currentDigest: inspectionFingerprint, currentStatus: "test", status: "test", ruleFiles: [], indexPaths: [], limitations: [], targets: [] }),
      catalogFingerprint: () => inspectionFingerprint,
      resolveConfigurationChoices: () => ({ obligations: [] }),
      inspectFastifyRoutes: (): FastifyRouteInspection => ({
        apiVersion: "monoatlas.fastify-route-inspection/v1",
        applicationId: "api",
        routes: [{ method: candidate.method, url: candidate.url, status: "new", declaration: null,
          observed: [], weakens: false, issues: [], proposal: candidate, source: null }],
        coveragePaths: [], inputs: [], unknown: [], errors: [], fingerprint: inspectionFingerprint,
      }),
      observeMonorepoChange: () => ({ entries: [], imports: [], consumers: [], limitations: [], verification: { commands: [] } }),
    } as ReturnType<typeof createChangePlanningOperations> & PlanningServices;
    const plan = planFastifyRoutes({ root, change: { kind: "configure-fastify-routes" as const,
      scope: { kind: "application" as const, applicationId: "api" }, routes: [{ method: candidate.method, url: candidate.url }],
      expectedFingerprint: inspectionFingerprint } }, operations);

    expect(plan.status).toBe("reviewable");
    expect(plan.preconditions).toContainEqual(expect.objectContaining({ path: ".monoatlas/config/api.yaml", kind: "file" }));
    const writes = operations.patchConfigurationFiles(operations.loadConfigurationFiles(root), plan.targetContract);
    expect(writes.map(({ path: file }) => file)).toEqual([".monoatlas/config/api.yaml"]);
    expect(writes[0].contents).toContain("# Canonical API owner declaration.");
    expect(serverHttp(parseServerApplication(writes[0].contents ?? "").architecture).routes).toContainEqual(candidate);

    fs.appendFileSync(apiPath, "# changed after review\n");
    expect(() => makeSteps(root, plan)).toThrow("Configuration source changed: .monoatlas/config/api.yaml");
  });
});
