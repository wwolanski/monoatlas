/*
 * @scenario-id monoatlas-analyzer-changes-monorepo-additions
 * @targets package:analyzer
 * @scenario integrates a complete server seed into repository configuration, workspaces and tooling
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: integrates a complete server seed into repository configuration, workspaces and tooling
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { createServerModuleSeed } from "#src/features/seed/index.js";
import { readFixtureYaml, readKnip, readManifest, readProject } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { createServerSeedDesign, createServerSeedProject } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange } from "@monoatlas/analyzer/workspace";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
const write = (root: string, relative: string, contents: string) => {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
};

interface ServerFixture {
  units: string[]; registration?: "explicit" | "autoload"; http?: boolean; workers?: boolean;
  schedule?: boolean; compositionLayer?: string; autoloadEntries?: string[]; publicEntry?: string;
}
function fixture({ server = null }: { server?: ServerFixture | null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-additions-"));
  roots.push(root);
  const apps = [{ id: "storefront" as const, workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }];
  const servers = server ? [{ id: "api" as const, workspaceId: "api", root: "services/api", units: server.units }] : [];
  const config: FixtureConfig<"storefront", "api"> = repositoryModelConfig<"storefront", "api">({ apps, servers, packages: [], unmanaged: [] });
  config.tooling.tools.knip.config = ".monoatlas/knip.json";
  let serverProject;
  if (server) {
    serverProject = createServerSeedProject(createServerSeedDesign({
      applicationId: "api", root: "services/api", units: server.units,
      starters: true, example: false, registration: server.registration ?? "explicit",
      http: server.http ?? true, schedule: server.schedule ?? false, workers: server.workers ?? false,
    }));
    Object.assign(config.applications.api, { architecture: structuredClone(serverProject.architecture) });
    if (server.compositionLayer) config.applications.api.architecture.layers.composition = server.compositionLayer;
    if (server.autoloadEntries) config.applications.api.architecture.fastify!.autoloadEntries = server.autoloadEntries;
    if (server.publicEntry) {
      const architecture = config.applications.api.architecture;
      architecture.entries.public = server.publicEntry;
      architecture.fastify!.modules = Object.fromEntries(server.units.map((unit) => [unit,
        `${architecture.directories.units}/${unit}/register-http.ts`]));
      architecture.fastify!.autoloadEntries = architecture.fastify!.autoloadEntries.map((entry) =>
        entry.startsWith(`${architecture.directories.units}/*/`) ? `${architecture.directories.units}/*/register-http.ts` : entry);
      serverProject = { ...serverProject, entries: serverProject.entries.map((entry) => ({
        ...entry,
        path: entry.path.replace(/\/modules\/([^/]+)\/index\.ts$/, `/modules/$1/${server.publicEntry}`),
        ...(entry.content ? { content: entry.content.replaceAll("/index.ts", `/${server.publicEntry}`) } : {}),
      })) };
    }
  }

  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({
    name: "fixture", private: true, type: "module", workspaces: ["apps/*", "services/*"], scripts: {},
  }, null, 2)}\n`);
  write(root, "tsconfig.json", `${JSON.stringify({ files: [], references: [] }, null, 2)}\n`);
  write(root, "apps/storefront/package.json", `${JSON.stringify({ name: "@example/storefront", private: true }, null, 2)}\n`);
  const knip = { $schema: "https://unpkg.com/knip@6/schema.json", workspaces: {} };
  if (serverProject) {
    const serverKnip = readKnip(serverProject.entries.find((entry) => entry.path === ".monoatlas/knip.json")!.content!);
    Object.assign(knip.workspaces, serverKnip.workspaces);
    write(root, "services/api/package.json", `${JSON.stringify({ name: "@example/api", private: true }, null, 2)}\n`);
    for (const entry of serverProject.entries) {
      if (entry.kind === "file" && entry.path.startsWith("services/api/")) write(root, entry.path, entry.content!);
    }
  }
  write(root, ".monoatlas/knip.json", `${JSON.stringify(knip, null, 2)}\n`);
  return root;
}

function plan(root: string, change: { kind: string; [key: string]: unknown }) {
  const result = planRepositoryChange({ root, change });
  return result as typeof result & { targetContract: FixtureConfig<never, "api"> };
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("add-server monorepo planning", () => {
  it("integrates a complete server seed into repository configuration, workspaces and tooling", () => {
    const root = fixture();
    const design = createServerSeedDesign({
      applicationId: "catalog-api", root: "services/catalog-api", units: ["catalog"],
      starters: true, example: false, registration: "explicit",
    });
    const result = plan(root, { kind: "add-server", design, name: "@example/catalog-api" });

    expect(result).toMatchObject({
      status: "requires-work",
      scope: { kind: "application", application: "catalog-api", path: "services/catalog-api" },
      targetContract: {
        workspaces: { "catalog-api": { root: "services/catalog-api", manifest: "services/catalog-api/package.json" } },
        applications: { "catalog-api": { profile: { id: "node-server" }, units: ["catalog"] } },
      },
    });
    expect(result.targetContract.tooling.typescript.projects).toContain("services/catalog-api/tsconfig.json");
    expect(result.targetContract.tooling.tools.typecheck.projects).toContain("services/catalog-api/tsconfig.json");
    expect(result.targetContract.tooling.typescript.manifest).toContain("services/catalog-api/src/**/*.ts");
    expect(result.targetContract.tooling.testing.roots).toContainEqual({ path: "services/catalog-api/tests", ownership: "external" });
    expect(result.operations).toContainEqual(expect.objectContaining({ kind: "update-config", path: ".monoatlas/config.yaml" }));

    const workspaceManifest = readManifest(result.operations.find((entry) => entry.path === "services/catalog-api/package.json")!.contents!);
    const rootManifest = readManifest(result.operations.find((entry) => entry.path === "package.json")!.contents!);
    const tsconfig = readProject(result.operations.find((entry) => entry.path === "services/catalog-api/tsconfig.json")!.contents!);
    const knip = readKnip(result.operations.find((entry) => entry.path === ".monoatlas/knip.json")!.contents!);
    const reference = readProject(result.operations.find((entry) => entry.path === "tsconfig.json")!.contents!);
    expect(workspaceManifest.name).toBe("@example/catalog-api");
    expect(rootManifest.scripts).toMatchObject({
      "build:catalog-api": "npm run build --workspace @example/catalog-api",
      "test:catalog-api": "npm run test --workspace @example/catalog-api",
    });
    expect(tsconfig.compilerOptions.composite).toBe(true);
    expect(reference.references).toContainEqual({ path: "./services/catalog-api" });
    expect(knip.workspaces["services/catalog-api"]).toMatchObject({
      entry: ["src/app/bootstrap/main.ts", "src/scripts/export-openapi.ts", "tests/**/*.integration.test.ts"],
    });
    expect(result.operations.some((entry) => entry.path === "services/catalog-api/src/app/assembly/index.ts")).toBe(true);
  });

  it("blocks an existing target root and never schedules overwrites", () => {
    const root = fixture();
    write(root, "services/catalog-api/README.md", "keep this directory\n");
    const design = createServerSeedDesign({ applicationId: "catalog-api", root: "services/catalog-api" });
    const result = plan(root, { kind: "add-server", design, name: "@example/catalog-api" });

    expect(result.status).toBe("blocked");
    expect(result.blockers).toContainEqual(expect.objectContaining({ code: "server-root-collision", path: "services/catalog-api" }));
    expect(result.operations.some((entry) => entry.kind === "update-file" && entry.path === "services/catalog-api/README.md")).toBe(false);
    expect(result.operations.some((entry) => entry.path.startsWith("services/catalog-api/"))).toBe(false);
    expect(result.operations.some((entry) => entry.path === ".monoatlas/config.yaml")).toBe(false);
  });

  it("rejects incomplete and open add-server requests", () => {
    const root = fixture();
    expect(() => plan(root, { kind: "add-server", design: { apiVersion: "monoatlas.server-seed-design/v1" }, name: "@example/api" }))
      .toThrow(/requires "applicationId"/);
    const design = createServerSeedDesign({ applicationId: "api", root: "services/api" });
    expect(() => plan(root, { kind: "add-server", design, name: "@example/api", force: true }))
      .toThrow(/Unknown or unsupported add-server change field/);
  });
});

describe("add-module monorepo planning", () => {
  it.each([[false, false], [false, true], [true, false], [true, true]])(
    "projects the full seed's module files with HTTP=%s and starters=%s", (http, starters) => {
      const design = createServerSeedDesign({ applicationId: "api", root: "services/api", units: ["billing"],
        starters, example: false, registration: "explicit", http });
      const full = createServerSeedProject(design);
      const projection = createServerModuleSeed({ root: "services/api", unit: "billing", starters, architecture: full.architecture });
      const moduleRoot = "services/api/src/modules/billing";
      const comparable = (entries: readonly { path: string; kind: string; content?: string }[]) => entries
        .filter(({ path }) => path === moduleRoot || path.startsWith(`${moduleRoot}/`))
        .map(({ path, kind, content }) => ({ path, kind, content })).sort((a, b) => a.path.localeCompare(b.path));
      expect(projection.module).toEqual(full.architecture.modules.billing);
      expect(comparable(projection.entries)).toEqual(comparable(full.entries));
    },
  );
  it.each([false, true])("preserves a separately authored OpenAPI exporter with starters=%s", (starters) => {
    const root = fixture({ server: { units: ["orders"] } });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const config = readFixtureYaml<FixtureConfig<never, "api">>(fs.readFileSync(configPath, "utf8"));
    const fastify = config.applications.api.architecture.fastify!;
    const exporter = { file: "src/app/assembly/openapi.ts", export: "exportOpenApi" };
    fastify.options.openapiExport = { artifact: "dist/openapi.json", entry: exporter };
    write(root, ".monoatlas/config.yaml", stringify(config));
    write(root, "services/api/src/app/assembly/openapi.ts", "export function exportOpenApi() {}\n");

    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters });

    expect(result.blockers).toEqual([]);
    expect(result.targetContract.applications.api.architecture.fastify!.options).toEqual(fastify.options);
    expect(result.operations).toContainEqual(expect.objectContaining({ path: "services/api/src/modules/billing/register-http.ts", kind: "create-file" }));
    expect(result.operations.some(({ path }) => path === "services/api/src/app/assembly/openapi.ts")).toBe(false);
  });

  it("renders only a new module, updates its declared architecture and leaves assembly wiring as a task", () => {
    const root = fixture({ server: { units: ["orders"] } });
    const assemblyPath = path.join(root, "services/api/src/app/assembly/index.ts");
    const assemblyBefore = fs.readFileSync(assemblyPath, "utf8");
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing" });

    expect(result.status).toBe("requires-work");
    expect(result.change).toMatchObject({ starters: false });
    expect(result.scope).toMatchObject({ kind: "application", application: "api", module: "billing", path: "services/api/src/modules/billing" });
    expect(result.targetContract.applications.api.units).toEqual(["billing", "orders"]);
    expect(result.targetContract.applications.api.architecture.modules.billing).toEqual({ portsAndAdapters: true, portsAndAdaptersLayout: "flat" });
    expect(result.targetContract.applications.api.architecture.fastify!.modules.billing).toBe("src/modules/billing/register-http.ts");
    expect(result.tasks).toContainEqual(expect.objectContaining({ code: "wire-server-module", path: "services/api/src/app/assembly/build-app.ts" }));
    expect(result.operations.some((entry) => entry.path.startsWith("services/api/src/modules/billing/") && entry.kind === "create-file")).toBe(true);
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/application/ports")).toBe(false);
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/infrastructure/adapters")).toBe(false);
    expect(result.operations.some((entry) => entry.path.endsWith("/.gitkeep"))).toBe(false);
    expect(result.operations.some((entry) => entry.path.includes("/billing/") && entry.path.endsWith("README.md"))).toBe(false);
    expect(result.operations.some((entry) => entry.path === "services/api/src/app/assembly/index.ts")).toBe(false);
    expect(fs.readFileSync(assemblyPath, "utf8")).toBe(assemblyBefore);
  });

  it("includes module boundary directories and a minimal entrypoint when starters are enabled", () => {
    const root = fixture({ server: { units: ["orders"] } });
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters: true });

    const index = result.operations.find((entry) => entry.path === "services/api/src/modules/billing/index.ts");
    expect(index).toMatchObject({ kind: "create-file" });
    expect(index!.contents).toContain("export {};");
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/register-http.ts")).toBe(true);
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/application/ports")).toBe(true);
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/infrastructure/adapters")).toBe(true);
    expect(result.operations.some((entry) => entry.path.includes("/billing/") && entry.path.endsWith("README.md"))).toBe(false);
  });

  it("uses a configured root public entry when adding a module", () => {
    const root = fixture({ server: { units: ["orders"], publicEntry: "module-api.ts" } });
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters: false });

    expect(result.targetContract.applications.api.architecture.entries.public).toBe("module-api.ts");
    expect(result.targetContract.applications.api.architecture.modules.billing).toEqual({ portsAndAdapters: true, portsAndAdaptersLayout: "flat" });
    expect(result.targetContract.applications.api.architecture.fastify!.modules.billing).toBe("src/modules/billing/register-http.ts");
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/module-api.ts")).toBe(true);
    expect(result.operations.some((entry) => entry.path === "services/api/src/modules/billing/index.ts")).toBe(false);
    expect(result.tasks).toContainEqual(expect.objectContaining({ code: "wire-server-module", path: "services/api/src/app/assembly/build-app.ts" }));
  });

  it("adds a business module to a background-only server without creating runtime registrations", () => {
    const root = fixture({ server: { units: ["orders"], http: false, schedule: true, workers: true } });
    const before = readFixtureYaml<FixtureConfig<never, "api">>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).applications.api.architecture;
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters: true });
    const after = result.targetContract.applications.api.architecture;

    expect(result.blockers).toEqual([]);
    expect(after.fastify).toBeUndefined();
    expect(after.schedule).toEqual(before.schedule);
    expect(after.workers).toEqual(before.workers);
    expect(result.tasks.some(({ code }) => code === "wire-server-module")).toBe(false);
    const source = result.operations.filter(({ kind, path }) => kind === "create-file" && path.includes("/billing/"));
    expect(source.map(({ path, contents }) => [path, contents])).toEqual([
      ["services/api/src/modules/billing/index.ts", "export {};\n"],
    ]);
  });

  it("uses the declared layer path and limits autoload additions to the new registration file", () => {
    const root = fixture({ server: { units: ["orders"], compositionLayer: "wiring", registration: "autoload",
      autoloadEntries: ["src/app/plugins/health.ts", "src/modules/orders/register-http.ts"] } });
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters: false });

    expect(result.blockers).toEqual([]);
    expect(result.targetContract.applications.api.architecture.fastify!.autoloadEntries).toEqual([
      "src/app/plugins/health.ts", "src/modules/orders/register-http.ts", "src/modules/billing/register-http.ts",
    ]);
    expect(result.operations).toContainEqual(expect.objectContaining({
      path: "services/api/src/modules/billing/register-http.ts",
      contents: 'export { default } from "./wiring/fastify-plugin.ts";\n',
    }));
    expect(result.operations).toContainEqual(expect.objectContaining({ path: "services/api/src/modules/billing/wiring/fastify-plugin.ts" }));
    expect(result.tasks).toContainEqual(expect.objectContaining({
      code: "wire-server-module", message: expect.stringContaining("Verify that the autoload registration"),
    }));
  });

  it("dry-runs and applies the public monorepo plan while persisting the YAML contract", async () => {
    const root = fixture({ server: { units: ["orders"] } });
    const change = { kind: "add-module", application: "api", unit: "billing", starters: false };
    const result = planRepositoryChange({ root, change });
    const configPath = path.join(root, ".monoatlas/config.yaml");
    const configBefore = fs.readFileSync(configPath, "utf8");
    const moduleEntry = path.join(root, "services/api/src/modules/billing/index.ts");

    expect(result.change).toEqual(change);
    expect(result.monorepoChange).toMatchObject({
      apiVersion: "monoatlas.monorepo-change/v1",
      kind: "add-module",
      configurationPaths: [
        ["applications", "api", "architecture", "fastify", "modules", "billing"],
        ["applications", "api", "architecture", "modules", "billing"],
        ["applications", "api", "units"],
      ],
    });
    const preview = await applyRepositoryChangePlan({ root, plan: result, dryRun: true });
    expect(preview).toMatchObject({ ok: true, status: "dry-run", verification: { status: "not-run" } });
    expect(fs.readFileSync(configPath, "utf8")).toBe(configBefore);
    expect(fs.existsSync(moduleEntry)).toBe(false);

    const applied = await applyRepositoryChangePlan({ root, plan: result });
    expect(applied).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    const persisted = readFixtureYaml<FixtureConfig<never, "api">>(fs.readFileSync(configPath, "utf8"));
    expect(persisted.applications.api.units).toEqual(["billing", "orders"]);
    expect(persisted.applications.api.architecture.modules.billing).toEqual({ portsAndAdapters: true, portsAndAdaptersLayout: "flat" });
    expect(persisted.applications.api.architecture.fastify!.modules.billing).toBe("src/modules/billing/register-http.ts");
    expect(fs.existsSync(moduleEntry)).toBe(true);
  });

  it("blocks a pre-existing module path and retains existing files", () => {
    const root = fixture({ server: { units: ["orders"] } });
    const existing = "services/api/src/modules/billing/index.ts";
    write(root, existing, "export const preserved = true;\n");
    const result = plan(root, { kind: "add-module", application: "api", unit: "billing", starters: true });

    expect(result.status).toBe("blocked");
    expect(result.blockers.some((entry) => ["module-path-collision", "file-collision"].includes(entry.code) && entry.path?.includes("billing"))).toBe(true);
    expect(result.operations.some((entry) => entry.path === existing)).toBe(false);
    expect(result.operations.some((entry) => entry.path.startsWith("services/api/src/modules/billing/"))).toBe(false);
    expect(result.operations.some((entry) => entry.path === ".monoatlas/config.yaml")).toBe(false);
    expect(fs.readFileSync(path.join(root, existing), "utf8")).toBe("export const preserved = true;\n");
  });

  it("rejects an unknown application and duplicate module without replacing declarations", () => {
    const root = fixture({ server: { units: ["orders"] } });
    const unknown = plan(root, { kind: "add-module", application: "missing", unit: "billing", starters: true });
    const duplicate = plan(root, { kind: "add-module", application: "api", unit: "orders", starters: true });
    expect(unknown.status).toBe("blocked");
    expect(unknown.blockers).toContainEqual(expect.objectContaining({ code: "application-unknown" }));
    expect(duplicate.status).toBe("blocked");
    expect(duplicate.blockers).toContainEqual(expect.objectContaining({ code: "module-exists" }));
  });
});
