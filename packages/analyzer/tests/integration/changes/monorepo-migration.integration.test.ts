/*
 * @scenario-id monoatlas-analyzer-changes-monorepo-migration
 * @targets package:analyzer
 * @scenario extracts a pure file and rewrites its consumer through the public package API
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: extracts a pure file and rewrites its consumer through the public package API
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { makeSteps } from "#src/features/changes/infrastructure/workspace/change-execution.js";
import { readFixtureYaml, readManifest, readProject } from "#tests/support/changes-documents.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { authorRepositoryConfiguration, createServerHttp, createServerSchedule, createServerWorkers } from "@monoatlas/analyzer/architecture";
import { planRepositoryChange, recoverRepositoryChangePlan, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

import { type FixtureConfig, repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
function write(root: string, relative: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
  fs.writeFileSync(path.join(root, relative), text);
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-r8-migration-"));
  roots.push(root);
  const config = repositoryModelConfig({ apps: [{ id: "shop", workspaceId: "shop", root: "apps/shop", units: [] }], servers: [], packages: [], unmanaged: [] });
  write(root, ".monoatlas/config.yaml", stringify(config));
  write(root, "package.json", JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*", "packages/*"] }));
  write(root, "apps/shop/package.json", JSON.stringify({ name: "@shop/client", private: true }));
  write(root, "tsconfig.json", JSON.stringify({ files: [], references: [{ path: "apps/shop" }] }));
  write(root, "apps/shop/tsconfig.json", JSON.stringify({ compilerOptions: { composite: true }, include: ["src"] }));
  write(root, "apps/shop/src/money.ts", "export const add = (a: number, b: number) => a + b;\n");
  write(root, "apps/shop/src/consumer.ts", 'import { add } from "./money.js";\nexport const result = add(2, 3);\n');
  return root;
}
const extraction = {
  kind: "extract-package", source: { kind: "application", id: "shop" },
  package: { packageId: "money", workspaceId: "money", name: "@shop/money", root: "packages/money", blueprint: "pure", distribution: "publishable", examples: false, consumers: ["shop"] },
  files: [{ from: "apps/shop/src/money.ts", to: "src/money.ts" }], entry: "apps/shop/src/money.ts",
};
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("bounded monorepo migration", () => {
  it("extracts a pure file and rewrites its consumer through the public package API", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: extraction });
    expect(plan.blockers).toEqual([]);
    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "move-file", path: "apps/shop/src/money.ts", to: "packages/money/src/money.ts" }));
    expect(plan.operations.find((op) => op.path === "apps/shop/src/consumer.ts")!.contents!).toContain('from "@shop/money"');
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    const preview = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(preview.ok).toBe(true);
    expect(fs.existsSync(path.join(root, "packages/money"))).toBe(false);
    const result = await applyRepositoryChangePlan({ root, plan });
    expect(result).toMatchObject({ ok: true, status: "requires-work", verification: { status: "not-run" } });
    expect(fs.readFileSync(path.join(root, "packages/money/src/index.ts"), "utf8")).toContain('./money.js');
    expect(fs.existsSync(path.join(root, "apps/shop/src/money.ts"))).toBe(false);
    expect(readFixtureYaml<FixtureConfig<"shop", never>>(fs.readFileSync(path.join(root, ".monoatlas/config.yaml"), "utf8")).packages.money.name).toBe("@shop/money");
    expect(recoverRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
  });

  it("moves an application root and identity while preserving source bytes and project paths", async () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "application", id: "shop" }, id: "storefront", root: "frontends/storefront" } });
    expect(plan.blockers).toEqual([]);
    expect(plan.targetContract.applications.storefront.workspaceId).toBe("shop");
    expect(plan.targetContract.applications.shop).toBeUndefined();
    expect(plan.operations.find((op) => op.path === "tsconfig.json")!.contents!).toContain("frontends/storefront");
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, "frontends/storefront/src/consumer.ts"), "utf8")).toContain('"./money.js"');
    expect(fs.existsSync(path.join(root, "apps/shop/src/money.ts"))).toBe(false);
  });

  it("renames React feature membership in its canonical included owner map", () => {
    const root = fixture();
    const config = repositoryModelConfig({ apps: [{ id: "shop", workspaceId: "shop", root: "apps/shop", units: ["orders"] }], servers: [], packages: [], unmanaged: [] });
    const authored = authorRepositoryConfiguration(config);
    const { applications, ...rootConfiguration } = authored;
    write(root, ".monoatlas/config.yaml", `${stringify(rootConfiguration)}applications: !include config/applications.yaml\n`);
    write(root, ".monoatlas/config/applications.yaml", `# Feature ownership is explicit.\n${stringify(applications)}`);
    write(root, "apps/shop/src/features/orders/domain/order.ts", "export const order = true;\n");

    const plan = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "unit", id: "orders", application: "shop" }, id: "sales" } });

    expect(plan.blockers).toEqual([]);
    expect(plan.targetContract.applications.shop).not.toHaveProperty("units");
    expect((plan.targetContract as FixtureConfig<"shop", never>).applications.shop.architecture.features.orders).toBeUndefined();
    expect((plan.targetContract as FixtureConfig<"shop", never>).applications.shop.architecture.features.sales).toBeDefined();
    expect(plan.monorepoChange!.configurationPaths).toContainEqual(["applications", "shop", "architecture", "features", "orders"]);
    expect(plan.monorepoChange!.configurationPaths).toContainEqual(["applications", "shop", "architecture", "features", "sales"]);

    const steps = makeSteps(root, plan);
    const configStep = steps.find(({ path: target }) => target === ".monoatlas/config/applications.yaml");
    expect(configStep!.after!).toContain("# Feature ownership is explicit.");
    const updated = readFixtureYaml<FixtureConfig<"shop", never>["applications"]>(configStep!.after!);
    expect(updated.shop).not.toHaveProperty("units");
    expect(updated.shop.architecture.features.orders).toBeUndefined();
    expect(updated.shop.architecture.features.sales).toBeDefined();
  });

  it("applies reviewed moves of generated files with underscore prefixes", async () => {
    const root = fixture();
    const contents = "export const generatedExample = true;\n";
    write(root, "apps/shop/src/_money.example.ts", contents);
    const plan = planRepositoryChange({ root, change: { kind: "rename-owner",
      owner: { kind: "application", id: "shop" }, root: "frontends/storefront" } });
    expect(plan.blockers).toEqual([]);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, "frontends/storefront/src/_money.example.ts"), "utf8")).toBe(contents);
    expect(fs.existsSync(path.join(root, "apps/shop/src/_money.example.ts"))).toBe(false);
  });

  it("keeps HTTP and background handlers linked after a server module rename", () => {
    const root = fixture();
    const config = repositoryModelConfig({ apps: [], packages: [], unmanaged: [],
      servers: [{ id: "api", workspaceId: "api", root: "apps/api", units: ["orders"] }] });
    const architecture = config.applications.api.architecture;
    Object.assign(architecture, { fastify: { ...createServerHttp(architecture), registration: "autoload",
      modules: { orders: "src/modules/orders/register-http.ts" }, autoloadEntries: ["src/modules/orders/register-http.ts"] } });
    architecture.fastify!.routeCoverage = { paths: ["src/modules/orders/presentation"] };
    architecture.fastify!.openapi = { file: "contracts/api.json", prefix: "", operations: [{
      method: "GET", url: "/orders", file: "src/modules/orders/presentation/routes.ts", kind: "business",
    }] };
    write(root, "apps/api/contracts/api.json", JSON.stringify({
      openapi: "3.0.3", info: { title: "Orders", version: "1.0.0" },
      paths: { "/orders": { get: { responses: { 200: {
        description: "Orders", content: { "application/json": { schema: { type: "object" } } },
      } } } } },
    }));
    architecture.schedule = { ...createServerSchedule(architecture),
      jobs: [{ id: "maintenance", handler: { module: "orders", export: "maintain" }, schedule: { everyMs: 1000 } }] };
    Object.assign(architecture, { workers: { ...createServerWorkers(architecture), queues: ["orders"],
      consumers: [{ id: "worker", queue: "orders", handler: { module: "orders", export: "consume" } }] } });
    write(root, ".monoatlas/config.yaml", stringify(config));
    write(root, "apps/api/package.json", JSON.stringify({ name: "@shop/api", type: "module", private: true }));
    write(root, "apps/api/src/modules/orders/index.ts", "export function maintain() {}\nexport function consume() {}\n");
    write(root, "apps/api/src/modules/orders/register-http.ts", "export default async function registerOrders() {}\n");
    const plan = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "unit", id: "orders", application: "api" }, id: "sales" } });
    expect(plan.blockers).toEqual([]);
    const declarations = (plan.targetContract as FixtureConfig<never, "api">).applications.api.architecture;
    expect(declarations.fastify!.modules).toEqual({ sales: "src/modules/sales/register-http.ts" });
    expect(declarations.fastify!.autoloadEntries).toEqual(["src/modules/sales/register-http.ts"]);
    expect(declarations.fastify!.routeCoverage!.paths).toEqual(["src/modules/sales/presentation"]);
    expect(declarations.fastify!.openapi!.operations[0].file).toBe("src/modules/sales/presentation/routes.ts");
    expect((declarations.fastify as typeof declarations.fastify & { openapiEvidence: { importedRoutes: { file: string }[] } }).openapiEvidence.importedRoutes[0].file).toBe("src/modules/sales/presentation/routes.ts");
    expect(plan.tasks).toContainEqual(expect.objectContaining({
      code: "review-server-autoload", path: "apps/api/src/app/assembly/build-app.ts",
    }));
    expect(declarations.schedule!.jobs[0].handler.module).toBe("sales");
    expect(declarations.workers!.consumers[0].handler.module).toBe("sales");
    const relocation = planRepositoryChange({ root, change: { kind: "rename-owner",
      owner: { kind: "application", id: "api" }, root: "services/api" } });
    expect(relocation.blockers).toContainEqual(expect.objectContaining({ code: "openapi-specification-move", path: "apps/api/contracts/api.json" }));
  });

  it("refuses unknown references, case-only rename, collisions and traversal before writes", async () => {
    const root = fixture();
    write(root, "apps/shop/src/dynamic.ts", 'const target = "./money.js";\nexport const load = () => import(target);\n');
    const dynamic = planRepositoryChange({ root, change: extraction });
    expect(dynamic.status).toBe("blocked");
    expect(await applyRepositoryChangePlan({ root, plan: dynamic })).toMatchObject({ ok: false });
    const caseOnly = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "application", id: "shop" }, root: "apps/Shop" } });
    expect(caseOnly.blockers.some((entry) => entry.code === "case-only-rename")).toBe(true);
    expect(() => planRepositoryChange({ root, change: { ...extraction, files: [{ from: "../other.ts", to: "src/money.ts" }] } })).toThrow(TypeError);
    write(root, "packages/money/src/money.ts", "user content\n");
    const collision = planRepositoryChange({ root, change: extraction });
    expect(collision.status).toBe("blocked");
    expect(fs.readFileSync(path.join(root, "packages/money/src/money.ts"), "utf8")).toBe("user content\n");
  });

  it("invalidates relevant metadata and consumer changes while preserving unrelated edits", () => {
    const root = fixture();
    write(root, "notes.ts", "export const unrelated = 1;\n");
    const plan = planRepositoryChange({ root, change: extraction });
    write(root, "notes.ts", "export const unrelated = 2;\n");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    write(root, "package-lock.json", JSON.stringify({ lockfileVersion: 3 }));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(false);
    const next = planRepositoryChange({ root, change: extraction });
    const lintProject = (next.targetContract as FixtureConfig<"shop", never>).tooling.typescript.lintProject;
    expect(next.preconditions).toContainEqual(expect.objectContaining({ path: lintProject }));
    write(root, lintProject!, JSON.stringify({ files: [] }));
    expect(validateRepositoryChangePlan({ root, plan: next }).valid).toBe(false);
    const afterToolChange = planRepositoryChange({ root, change: extraction });
    write(root, "apps/shop/src/consumer.ts", 'import { add } from "./money.js";\nexport const result = add(4, 5);\n');
    expect(validateRepositoryChangePlan({ root, plan: afterToolChange }).valid).toBe(false);
  });

  it("keeps extraction dependencies inside public package boundaries and rejects folded collisions", () => {
    const root = fixture();
    write(root, "apps/shop/src/helper.ts", "export const value = 1;\n");
    write(root, "apps/shop/src/money.ts", 'import { value } from "./helper.js";\nexport const add = (a: number, b: number) => a + b + value;\n');
    const openGraph = planRepositoryChange({ root, change: extraction });
    expect(openGraph.blockers).toContainEqual(expect.objectContaining({ code: "extraction-private-dependency" }));
    const files = [...extraction.files, { from: "apps/shop/src/helper.ts", to: "src/helper.ts" }];
    const closedGraph = planRepositoryChange({ root, change: { ...extraction, files } });
    expect(closedGraph.blockers).toEqual([]);
    expect(closedGraph.operations.find((op) => op.path === "apps/shop/src/money.ts")!.contents!).toContain('"./helper.js"');
    write(root, "apps/shop/src/private-consumer.ts", 'export { value } from "./helper.js";\n');
    const privateApi = planRepositoryChange({ root, change: { ...extraction, files } });
    expect(privateApi.blockers).toContainEqual(expect.objectContaining({ code: "extraction-private-consumer" }));
    expect(() => planRepositoryChange({ root, change: { ...extraction, files: [
      { from: "apps/shop/src/money.ts", to: "src/Util.ts" },
      { from: "apps/shop/src/helper.ts", to: "src/util.ts" },
    ] } })).toThrow("case-insensitively distinct");
  });

  it("does not rewrite unrelated unresolved imports while extracting an isolated pure graph", () => {
    const root = fixture();
    write(root, "apps/shop/src/unfinished.ts", 'export { future } from "./future.js";\n');
    const plan = planRepositoryChange({ root, change: extraction });
    expect(plan.blockers).toEqual([]);
    expect(plan.operations.some((op) => op.path === "apps/shop/src/unfinished.ts")).toBe(false);
  });

  it("renames package manifests, root dependencies and bare consumer imports together", async () => {
    const root = fixture();
    const creation = planRepositoryChange({ root, change: { ...extraction.package, kind: "add-package" } });
    expect(await applyRepositoryChangePlan({ root, plan: creation })).toMatchObject({ ok: true });
    const rootManifest = readManifest(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    rootManifest.devDependencies = { "@shop/money": "^0.1.0" };
    write(root, "package.json", JSON.stringify(rootManifest));
    const plan = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "package", id: "money" }, name: "@shop/currency", id: "currency" } });
    expect(plan.blockers).toEqual([]);
    expect(plan.operations.find((op) => op.path === "package.json")!.contents!).toContain('"@shop/currency"');
    expect(plan.operations.find((op) => op.path === "apps/shop/src/app/packages/money.ts")!.contents!).toContain('"@shop/currency"');
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    const changed = readManifest(fs.readFileSync(path.join(root, "packages/money/package.json"), "utf8"));
    expect(changed.name).toBe("@shop/currency");
  });

  it("previews sibling project consumers and rebases local dependencies, aliases and moved configs", () => {
    const root = fixture();
    const creation = planRepositoryChange({ root, change: { ...extraction.package, consumers: [], kind: "add-package" } });
    for (const op of creation.operations) {
      if (op.kind === "create-directory") fs.mkdirSync(path.join(root, op.path), { recursive: true });
      if (op.kind === "create-file" || op.kind === "update-file") write(root, op.path, op.contents!);
    }
    write(root, ".monoatlas/config.yaml", stringify(creation.targetContract));
    const manifest = readManifest(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    manifest.devDependencies = { "@shop/money": "file:./packages/money" };
    write(root, "package.json", JSON.stringify(manifest));
    write(root, "apps/shop/tsconfig.json", JSON.stringify({ references: [{ path: "../../packages/money" }], files: [] }));
    write(root, "tsconfig.json", JSON.stringify({ files: [], compilerOptions: { baseUrl: ".", paths: { "@shop/money": ["packages/money/src/index.ts"] } } }));
    write(root, "tsconfig.base.json", "{}\n");
    const packageProject = readProject(fs.readFileSync(path.join(root, "packages/money/tsconfig.json"), "utf8"));
    packageProject.extends = "../../tsconfig.base.json";
    write(root, "packages/money/tsconfig.json", JSON.stringify(packageProject));
    const plan = planRepositoryChange({ root, change: { kind: "rename-owner", owner: { kind: "package", id: "money" }, name: "@shop/currency", root: "libraries/platform/money" } });
    expect(plan.blockers).toEqual([]);
    expect(plan.monorepoChange!.consumers).toContain("shop");
    const rootManifest = readManifest(plan.operations.find((op) => op.path === "package.json")!.contents!);
    expect(rootManifest.devDependencies).toEqual({ "@shop/currency": "file:./libraries/platform/money" });
    expect(rootManifest.scripts["build:money"]).toContain("--workspace @shop/currency");
    const aliases = readProject(plan.operations.find((op) => op.path === "tsconfig.json")!.contents!).compilerOptions.paths;
    expect(aliases).toEqual({ "@shop/currency": ["libraries/platform/money/src/index.ts"] });
    expect(readProject(plan.operations.find((op) => op.path === "apps/shop/tsconfig.json")!.contents!).references[0].path).toBe("../../libraries/platform/money");
    expect(readProject(plan.operations.find((op) => op.path === "packages/money/tsconfig.json")!.contents!).extends).toBe("../../../tsconfig.base.json");
  });
});
