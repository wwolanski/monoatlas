/*
 * @scenario-id monoatlas-analyzer-workspace-react-seed
 * @targets package:analyzer
 * @scenario builds the required React base and reports its unsupported static facts without errors
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: builds the required React base and reports its unsupported static facts without errors
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { renderSeedImportBlock, renderSeedModuleImports } from "#src/features/seed/domain/generation/seed-import-order.js";
import { seedJson, seedObject, seedConfiguration, seedConfigurationOnDisk } from "#tests/support/seed-json.js";
import { createReferenceArchitecture, createSeedDesign, createSeedProject,
  projectOwnerArchitecture, readRepositoryConfiguration, seedRuntimeCatalog, clientTestingCatalog } from "@monoatlas/analyzer/architecture";
import { loadConfig } from "@monoatlas/analyzer/config";
import { seedWorkspace, syncWorkspace } from "@monoatlas/analyzer/workspace";

function records(value: unknown) {
  if (!Array.isArray(value)) throw new TypeError("Expected a list in the analysis report.");
  return value.map((entry: unknown) => seedObject(entry));
}

const roots: string[] = [];
function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-react-seed-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const files = (project: ReturnType<typeof createSeedProject>) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content!]));
const exampleFile = (project: ReturnType<typeof createSeedProject>, exampleSet: string, artifact: string, pathHint = "") => project.entries.find((entry) =>
  entry.exampleSet === exampleSet && entry.path.includes(pathHint) && entry.path.includes(`_${artifact}.example.`));
// These tests exercise React runtime behavior; path layout is covered by seed-workspace.test.js.
const clientApplication = { client: { kind: "react-client" as const, root: "client" } };
const createClientSeedDesign = (options = {}) => createSeedDesign({ applications: clientApplication, ...options });
const seedClientWorkspace = (root: string, options = {}) => seedWorkspace(root, { applications: clientApplication, ...options });

describe("React runtime seed", () => {
  it("builds the required React base and reports its unsupported static facts without errors", () => {
    const project = createSeedProject(createClientSeedDesign({
      featureNames: ["orders"],
      selection: { starters: false, examples: [] },
    }));
    const content = files(project);
    expect(seedJson(content["client/package.json"]).devDependencies).not.toHaveProperty("@testing-library/user-event");
    expect(seedJson(content["client/package.json"]).devDependencies).not.toHaveProperty("@playwright/test");
    expect(content["client/src/app/main.ts"]).toContain('createElement("main"');
    expect(content["client/src/app/main.ts"]).not.toMatch(/GreetingFeature|OrdersFeature|from "@\//);
    expect(project.entries.filter((entry) => entry.contentKind === "starter" || entry.contentKind === "example")).toEqual([]);

    const reference = createReferenceArchitecture({
      architecture: projectOwnerArchitecture("react-client", project.design.architecture).architecture,
      paths: project.design.paths,
      featureName: "orders",
    });
    const sourceBases = project.entries.filter((entry) => entry.contentKind === "base" &&
      reference.nodes.some((node) => node.nodeId === entry.nodeId));
    expect(sourceBases.length).toBeGreaterThan(0);
    for (const entry of sourceBases) {
      expect(entry).toMatchObject({ kind: "file", required: true, presence: "required" });
      expect(entry.reason).toMatchObject({ code: expect.any(String), message: expect.any(String) });
      const node = reference.nodes.find((candidate) => candidate.nodeId === entry.nodeId);
      expect(node).toMatchObject({ path: entry.path, kind: "file", role: entry.role, required: true, presence: "required" });
    }

    const root = repository();
    for (const entry of project.entries) {
      const filename = path.join(root, entry.path);
      if (entry.kind === "directory") fs.mkdirSync(filename, { recursive: true });
      else if (entry.kind === "file") {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, entry.content!);
      }
    }
    fs.symlinkSync(path.join(process.cwd(), "node_modules"), path.join(root, "node_modules"), "junction");
    const build = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build"], {
      cwd: root, encoding: "utf8", timeout: 120_000, env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    expect(build.status, `${build.stdout}\n${build.stderr}`).toBe(0);
    const check = spawnSync(process.execPath, [path.join(process.cwd(), "packages/cli/bin/matlas.js"), "check", "--format", "json", "--full"], {
      cwd: root, encoding: "utf8", timeout: 120_000, env: { ...process.env, CI: "1", NO_COLOR: "1" },
    });
    expect(check.status, `${check.stdout}\n${check.stderr}`).toBe(0);
    const report = seedJson(check.stdout);
    expect(report.status).toBe("partial");
    expect(report.errors).toEqual([]);
    expect(records(report.diagnostics).filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(records(report.diagnostics).filter((diagnostic) => diagnostic.ruleId === "DEPS-002")).toEqual([]);
    expect(report.unknown).toEqual([]);
    expect(records(seedObject(report, "execution").records).filter(({ status }) => status === "failed" || status === "unknown")).toEqual([]);
    const manifest = seedJson(content["client/package.json"]);
    expect(seedObject(manifest, "scripts")).not.toHaveProperty("test");
    expect(seedObject(manifest, "scripts")).not.toHaveProperty("test:e2e");
    expect(seedObject(manifest, "scripts").verify).not.toContain("npm test");
    expect(seedObject(manifest, "scripts").verify).not.toContain("test:e2e");
  });

  it("keeps active optional integrations usable without materializing neutral runtime starters", () => {
    const project = createSeedProject(createClientSeedDesign({
      featureNames: ["orders"],
      architecture: {
        extensions: {
          "backend-integration": true,
          "server-cache": true,
          "client-state": true,
          "workflow-state": true,
          "global-state": true,
        },
        decisions: {
          "server-cache-library": "tanstack-query",
          "workflow-engine": "xstate",
          "global-state-engine": "zustand",
        },
        features: { orders: { decisions: { "state-engine": "zustand" } } },
      },
      selection: { starters: false, examples: [] },
    }));
    const content = files(project);
    expect(project.entries.filter((entry) => entry.contentKind === "starter" || entry.contentKind === "example")).toEqual([]);
    expect(content["client/src/app/main.ts"]).not.toMatch(/TanStack|WorkflowProvider|ApplicationStateProvider|GlobalStateProvider/);
    const dependencies = seedJson(content["client/package.json"]).dependencies;
    expect(dependencies).toMatchObject({
      "@tanstack/query-core": expect.any(String),
      "@tanstack/react-query": expect.any(String),
      "@xstate/react": expect.any(String),
      xstate: expect.any(String),
      zustand: expect.any(String),
    });
  });

  it.each([
    ["product-filters", { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "react" } }],
    ["cart-state", { extensions: { "client-state": true }, decisions: { "state-engine": "zustand" } }],
    ["order-draft", { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } }],
    ["order-fulfillment", { extensions: { "workflow-state": true }, decisions: { "workflow-engine": "xstate" } }],
    ["tanstack-query-orders", { extensions: { "backend-integration": true, "server-cache": true }, decisions: { "server-cache-library": "tanstack-query" } }],
    ["inventory-reservation", {}],
  ])("keeps the %s example pack namespaced and optional with starters disabled", (exampleSet, architecture) => {
    const project = createSeedProject(createClientSeedDesign({
      featureNames: ["orders"], architecture,
      selection: { starters: false, examples: [{ id: exampleSet, owner: "orders" }] },
    }));
    const examples = project.entries.filter((entry) => entry.contentKind === "example" && entry.kind === "file");
    expect(project.entries.filter((entry) => entry.contentKind === "starter")).toEqual([]);
    expect(examples.length).toBeGreaterThan(0);
    for (const entry of examples) {
      const filename = entry.path.slice(entry.path.lastIndexOf("/") + 1);
      expect(filename).toMatch(/^_.+\.example\.(?:(?:unit|integration|e2e)\.test\.)?[^.]+$/);
      expect(entry).toMatchObject({ contentKind: "example", required: false, presence: "optional", exampleSet });
      expect(entry.reason).toMatchObject({ code: "selected-example" });
      expect(entry.provenance).toEqual([expect.objectContaining({
        kind: "example", id: exampleSet, owner: "orders", scope: "feature", source: "catalog",
      })]);
    }
    const queryExampleArtifacts = examples.filter((entry) => [
      "_orders-demo-api.example.js", "_orders-orders.example.e2e.test.ts",
    ].some((name) => entry.path.endsWith(name))).map((entry) => entry.path.split("/").at(-1)).sort();
    expect(queryExampleArtifacts).toEqual(exampleSet === "tanstack-query-orders"
      ? ["_orders-demo-api.example.js", "_orders-orders.example.e2e.test.ts"] : []);
    const reference = createReferenceArchitecture({
      architecture: projectOwnerArchitecture("react-client", project.design.architecture).architecture,
      paths: project.design.paths,
      featureName: "orders",
    });
    for (const entry of project.entries.filter((candidate) => candidate.contentKind === "base" &&
      reference.nodes.some((node) => node.nodeId === candidate.nodeId))) {
      expect(entry).toMatchObject({ required: true, presence: "required" });
      expect(entry.reason).toMatchObject({ code: expect.any(String), message: expect.any(String) });
      const node = reference.nodes.find((candidate) => candidate.nodeId === entry.nodeId);
      expect(node).toMatchObject({ path: entry.path, role: entry.role, kind: "file", required: true, presence: "required" });
    }
  });

  it("sorts mixed-case configured aliases using the lint convention", () => {
    expect(renderSeedModuleImports([
      'import { OrdersFeature } from "@/Modules/orders/index.js";',
      'import { QueryProvider } from "@/app/providers/query-provider.js";',
    ])).toBe('import { QueryProvider } from "@/app/providers/query-provider.js";\nimport { OrdersFeature } from "@/Modules/orders/index.js";');
  });

  it("always generates React and installs nothing during preview or generation", () => {
    const content = files(createSeedProject(createClientSeedDesign()));
    expect(content["client/index.html"]).toContain("/src/app/main.ts");
    expect(seedJson(content["client/package.json"]).dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
    const root = repository();
    const options = { featureName: "orders" };
    const preview = seedClientWorkspace(root, { ...options, dryRun: true });
    expect(fs.readdirSync(root)).toEqual([]);
    const generated = seedClientWorkspace(root, options);
    expect(generated.design.apiVersion).toBe("monoatlas.seed-design/v2");
    expect(generated.projection).toEqual(preview.projection);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
    for (const entry of generated.projection.filter((entry: { kind: string }) => entry.kind === "file")) {
      expect(fs.readFileSync(path.join(root, entry.path), "utf8")).toBe(entry.content);
    }
    const authoredConfig = seedConfigurationOnDisk(root);
    expect(seedObject(authoredConfig, "applications", "client", "architecture").version).toBe(2);
    expect(seedObject(authoredConfig, "applications", "client", "architecture").features).toHaveProperty("orders");
    expect(readRepositoryConfiguration(authoredConfig).applications.client.architecture)
      .toHaveProperty("features.orders");
    const manifest = seedJson(fs.readFileSync(path.join(root, "client/package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
    const expectedDevDependencies = { ...seedRuntimeCatalog["react-vite"].devDependencies, ...clientTestingCatalog.devDependencies };
    delete expectedDevDependencies["@playwright/test"];
    delete expectedDevDependencies["@testing-library/user-event"];
    expect(manifest.devDependencies).toEqual(expectedDevDependencies);
    expect(loadConfig(root).applications.client.scaffolding?.runtime).toBe("react-vite");
    expect(seedClientWorkspace(root, options).files).toEqual([]);
    fs.writeFileSync(path.join(root, "client/src/app/main.ts"), "// My application\n");
    expect(() => seedClientWorkspace(root, options)).toThrow("different content");
    expect(fs.readFileSync(path.join(root, "client/src/app/main.ts"), "utf8")).toBe("// My application\n");
  });

  it("persists the generated test root and keeps a first sync from changing its paths", () => {
    const root = repository();
    const { design } = seedClientWorkspace(root);
    expect(design).toHaveProperty("paths.tests", "client/tests");
    const before = seedConfigurationOnDisk(root);
    syncWorkspace(root);
    expect(loadConfig(root).tooling.paths).toMatchObject(seedObject(before, "tooling", "paths"));
    expect(loadConfig(root).tooling.testing).toMatchObject({ roots: expect.arrayContaining([{ path: "client/tests", ownership: "mirrored" }]) });
  });

  it.each(["flat", "read-write"])("uses resolved roles with %s operations, renamed layers and multiple features", (organization) => {
    const project = createSeedProject(createClientSeedDesign({
      runtime: "react-vite", featureNames: ["orders", "billing"],
      applications: { client: { kind: "react-client" as const, root: "web/client" } },
      selection: { starters: true, examples: [] },
      architecture: { layers: { domain: "business", application: "logic", ui: "ui" },
        decisions: { "use-case-organization": organization } },
    }));
    const content = files(project);
    expect(seedJson(content["web/client/package.json"]).devDependencies).toHaveProperty("@testing-library/user-event");
    for (const name of ["billing", "orders"]) {
      expect(content[`web/client/src/features/${name}/business/greeting.ts`]).toContain("normalizeName");
      expect(content[`web/client/src/features/${name}/logic/${organization === "flat" ? "use-cases" : "write"}/greet.ts`])
        .toContain(`@/features/${name}/business/greeting.js`);
      expect(content[`web/client/src/features/${name}/composition/greeting-feature.tsx`])
        .toContain(`@/features/${name}/ui/components/greeting-form.js`);
      expect(content["web/client/src/app/main.ts"]).toContain(`@/features/${name}/index.js`);
    }
    expect(readRepositoryConfiguration(seedConfiguration(project.entries))
      .applications.client.testing?.runner).toBe("vitest");
    expect(content["web/client/tests/e2e/application-smoke.e2e.test.ts"]).toContain("renders the React application");
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.react-vite")
      .every((entry) => entry.technical === false && ((entry.contentKind === "base" && entry.required === true) || entry.required === false))).toBe(true);
  });

  it.each([
    { runtime: null },
    { runtime: "unknown" },
    { runtime: {} },
    { runtime: "react-vite", paths: { features: "modules" } },
    { runtime: "react-vite", paths: { tests: "client/src/tests" } },
    { runtime: "react-vite", paths: { source: "dist" } },
    { runtime: "react-vite", paths: { tests: "dist" } },
    { runtime: "react-vite", paths: { tests: ".monoatlas/e2e" } },
    { runtime: "react-vite", paths: { source: "tmp" } },
    { runtime: "react-vite", paths: { features: "client/src/node_modules/features" } },
    { runtime: "react-vite", architecture: { layers: { domain: "coverage" } } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "repository.app-main", owner: "repository" }] } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "feature.ui-components", owner: "orders" }] } },
  ])("rejects unsupported or contradictory runtime selections before writing: %j", (options) => {
    const root = repository();
    expect(() => seedClientWorkspace(root, { featureName: "orders", ...options, paths: { source: "src", ...options.paths } })).toThrow(TypeError);
    expect(fs.readdirSync(root)).toEqual([]);
  });


  it("preserves selected domain examples and required public entrypoint identity", () => {
    const project = createSeedProject(createClientSeedDesign({ runtime: "react-vite", featureNames: ["orders"],
      selection: { starters: true, examples: [{ id: "inventory-reservation", owner: "orders" }] },
    }));
    const entry = project.entries.find((item) => item.path === "client/src/features/orders/index.ts");
    if (!entry) throw new Error("Missing orders module");
    expect(entry.content).toContain("reserveStock");
    expect(entry.content).toContain("GreetingFeature");
    expect(entry.required).toBe(true);
    expect(entry.presence).toBe("required");
  });

  it("allows a nested tmp layer while reserving the ignored repository tmp root", () => {
    const content = files(createSeedProject(createClientSeedDesign({ runtime: "react-vite",
      selection: { starters: true, examples: [] },
      architecture: { layers: { domain: "tmp" } },
    })));
    expect(content["client/src/features/example/tmp/greeting.ts"]).toContain("normalizeName");
  });

  it("keeps the required global stylesheet import with starters disabled", () => {
    const content = files(createSeedProject(createClientSeedDesign({ runtime: "react-vite",
      selection: { starters: false, examples: [] },
    })));
    expect(content["client/src/shared/ui/styles/globals.css"]).toBeDefined();
    expect(content["client/src/app/main.ts"]).toContain("@/shared/ui/styles/globals.css");
  });
});

describe("TanStack Query runtime seed", () => {
  const architecture = {
    extensions: { "backend-integration": true, "server-cache": true },
    decisions: { "server-cache-library": "tanstack-query" },
  };

  it("generates a local HTTP orders example within resolved roles and pins its v5 packages", () => {
    const project = createSeedProject(createClientSeedDesign({
      runtime: "react-vite", featureNames: ["orders"], architecture,
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
    }));
    const content = files(project);
    const manifest = seedJson(content["client/package.json"]);
    expect(seedObject(manifest, "dependencies")["@tanstack/query-core"]).toMatch(/^5\./);
    expect(seedObject(manifest, "dependencies")["@tanstack/react-query"]).toMatch(/^5\./);
    expect(exampleFile(project, "tanstack-query-orders", "orders-queries")?.content).toContain("ordersQueryKey");
    expect(exampleFile(project, "tanstack-query-orders", "list-orders-api")?.content).toContain("/demo-api/orders/orders");
    expect(content["scripts/_orders-demo-api.example.js"]).toContain("export function ordersDemoApi()");
    expect(content["client/vite.config.js"]).toContain('from "../scripts/_orders-demo-api.example.js"');
    expect(exampleFile(project, "tanstack-query-orders", "query-client-provider")?.content).toContain("QueryClientProvider");
    expect(content["client/src/app/main.ts"]).not.toContain("@tanstack/react-query");
    expect(content["client/src/app/main.ts"]).toContain("features/orders/index.js");
    expect(exampleFile(project, "tanstack-query-orders", "order.types")?.content).not.toContain("function nextOrderStatus");
    expect(exampleFile(project, "tanstack-query-orders", "order")?.content).toContain("nextOrderStatus");
    const reference = createReferenceArchitecture({
      architecture: projectOwnerArchitecture("react-client", project.design.architecture).architecture,
      paths: project.design.paths,
      featureName: "orders",
    });
    expect(project.entries.filter((entry) => entry.contentKind === "base" &&
      reference.nodes.some((node) => node.nodeId === entry.nodeId))
      .every((entry) => entry.required === true && entry.presence === "required")).toBe(true);
  });

  it("adds selected Query integration to the default React application without enabling its example", () => {
    const foundation = files(createSeedProject(createClientSeedDesign({ featureNames: ["orders"], architecture,
      selection: { starters: true, examples: [] } })));
    const foundationManifest = seedJson(foundation["client/package.json"]);
    expect(foundationManifest.dependencies).toMatchObject({
      "@tanstack/query-core": expect.stringMatching(/^5\./),
      "@tanstack/react-query": expect.stringMatching(/^5\./),
    });
    expect(seedJson(foundation[".monoatlas/knip.json"]).ignoreDependencies).toBeUndefined();
    expect(foundation["client/src/features/orders/infrastructure/api/cache/orders-queries.ts"]).toBeUndefined();
    expect(foundation["client/src/app/providers/query-client-provider.tsx"]).toContain("QueryClientProvider");

    const plain = files(createSeedProject(createClientSeedDesign({ runtime: "react-vite", featureNames: ["plain"] })));
    expect(seedJson(plain["client/package.json"]).dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
  });

  it("generates only the integration provider unless its orders example is selected", () => {
    const project = createSeedProject(createClientSeedDesign({
      runtime: "react-vite", featureNames: ["orders"], architecture,
      selection: { starters: true, examples: [] },
    }));
    const content = files(project);
    const providerEntry = project.entries.find((entry) => entry.path === "client/src/app/providers/query-client-provider.tsx");
    expect(providerEntry).toMatchObject({
      contentKind: "starter",
      required: false,
      presence: "optional",
      templateId: "seed.runtime.tanstack-query.provider",
      reason: { code: "runtime-starter" },
    });
    const manifest = seedJson(content["client/package.json"]);
    expect(manifest.dependencies).toMatchObject({
      "@tanstack/query-core": expect.stringMatching(/^5\./),
      "@tanstack/react-query": expect.stringMatching(/^5\./),
    });
    expect(content["client/src/app/providers/query-client-provider.tsx"]).toContain('from "@tanstack/query-core"');
    expect(content["client/src/app/providers/query-client-provider.tsx"]).toContain('from "@tanstack/react-query"');
    expect(content["client/src/app/main.ts"]).toContain("ApplicationProviders");
    expect(content["client/src/app/main.ts"]).not.toContain("OrdersFeature");
    expect(content["scripts/orders-demo-api.js"]).toBeUndefined();
    expect(content["client/src/features/orders/infrastructure/api/cache/orders-queries.ts"]).toBeUndefined();
  });

  it("exports selected UI-state composition once alongside the Query example", () => {
    const project = createSeedProject(createClientSeedDesign({
      featureNames: ["orders"],
      architecture: {
        extensions: { "ui-state": true, "backend-integration": true, "server-cache": true },
        decisions: { "ui-state-engine": "react", "server-cache-library": "tanstack-query" },
      },
      selection: { examples: [
        { id: "product-filters", owner: "orders" },
        { id: "tanstack-query-orders", owner: "orders" },
      ] },
    }));
    const index = files(project)["client/src/features/orders/index.ts"];
    const scopeExport = 'export { FeatureProductFiltersScope } from "@/features/orders/composition/_product-filters-scope.example.js";';
    const exportedNames = [...index.matchAll(/^export \{ (\w+) \} from /gm)].map(([, name]) => name);
    expect(index.split("\n").filter((line: string) => line === scopeExport)).toHaveLength(1);
    expect(exportedNames).toContain("OrdersFeature");
    expect(new Set(exportedNames).size).toBe(exportedNames.length);
  });

  it("keeps DTO and event contracts local to their concrete custom-layout consumers", () => {
    const project = createSeedProject(createClientSeedDesign({
      runtime: "react-vite",
      featureNames: ["billing", "orders"],
      selection: { starters: true, examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
      applications: { client: { kind: "react-client" as const, root: "web/client" } },
      architecture: {
        decisions: { "http-client": "feature" },
        extensions: { "backend-integration": true },
        features: {
          orders: {
            decisions: {
              "api-contracts": "dto",
              "cache-invalidation": "events",
              "server-cache-library": "tanstack-query",
              "use-case-organization": "read-write",
            },
            extensions: { "server-cache": true },
          },
        },
        layers: { application: "usecases", composition: "wiring", domain: "model", infrastructure: "adapters", ui: "ui" },
      },
    }));
    const content = files(project);
    const dtoTypes = exampleFile(project, "tanstack-query-orders", "orders.types", "/adapters/api/dto/")?.content;
    const writeApi = exampleFile(project, "tanstack-query-orders", "change-order-status-api")?.content;
    const ordersAdapter = exampleFile(project, "tanstack-query-orders", "orders-api", "/adapters/")?.content;
    const events = exampleFile(project, "tanstack-query-orders", "order-events.types", "/usecases/events/")?.content;
    const eventBus = exampleFile(project, "tanstack-query-orders", "order-event-bus")?.content;
    const eventAdapter = exampleFile(project, "tanstack-query-orders", "invalidate-orders-on-event")?.content;
    const main = content["web/client/src/app/main.ts"];

    expect(dtoTypes).toContain("export interface OrderDto");
    expect(dtoTypes).not.toContain("ChangeOrderStatusDto");
    expect(writeApi).toContain("interface ChangeOrderStatusDto");
    expect(writeApi).not.toContain("export interface ChangeOrderStatusDto");
    expect(writeApi).not.toContain("import type { Order, OrderStatus }");
    expect(ordersAdapter).toContain("import type { OrdersPort }");
    expect(ordersAdapter).toContain("import type { Order }");
    expect(exampleFile(project, "tanstack-query-orders", "orders-query-options", "/wiring/")?.content)
      .toContain("listOrders(ordersApi, signal)");
    expect(events).toContain("export type OrderEventListener = (event: OrderStatusChangedEvent) => Promise<void>");
    expect(eventBus).toContain("export function createOrderEventBus()");
    expect(eventBus).toContain("await Promise.all([...listeners].map((listener) => listener(event)))");
    expect(eventAdapter).toContain("const invalidateOrderCache: OrderEventListener = async (event: OrderStatusChangedEvent)");
    expect(eventAdapter).toContain("await invalidateOrders(queryClient)");

    if (!writeApi) throw new Error("Missing write API");
    const valueBoundary = writeApi.indexOf("import type");
    const typeBlock = writeApi.slice(valueBoundary);
    expect(valueBoundary).toBeGreaterThanOrEqual(0);
    expect(typeBlock).toContain("import type { OrderDto }");
    expect(typeBlock).not.toContain("Order, OrderStatus");
    expect(typeBlock).not.toContain("\n\nimport type");
    const providerImport = main.indexOf("@/app/providers/_query-client-provider.example.js");
    expect(providerImport).toBeGreaterThan(-1);
    expect(providerImport).toBeLessThan(main.indexOf("@/features/billing/index.js"));
    expect(main.indexOf("@/features/billing/index.js")).toBeLessThan(main.indexOf("@/features/orders/index.js"));

    const defaultProject = createSeedProject(createClientSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      selection: { starters: true, examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
      architecture: {
        extensions: { "backend-integration": true },
        features: {
          orders: {
            decisions: {
              "api-contracts": "dto",
              "cache-invalidation": "events",
              "server-cache-library": "tanstack-query",
              "use-case-organization": "read-write",
            },
            extensions: { "server-cache": true },
          },
        },
      },
    }));
    const defaultContent = files(defaultProject);
    const defaultFeature = exampleFile(defaultProject, "tanstack-query-orders", "orders-feature")?.content;
    const defaultScope = exampleFile(defaultProject, "tanstack-query-orders", "order-composition-scope")?.content;
    const defaultEventAdapter = exampleFile(defaultProject, "tanstack-query-orders", "invalidate-orders-on-event")?.content;
    const defaultAppProvider = exampleFile(defaultProject, "tanstack-query-orders", "query-client-provider")?.content;
    expect(defaultFeature).toContain('import { getOrderCompositionScope } from "@/features/orders/composition/_order-composition-scope.example.js";');
    expect(defaultFeature).not.toContain("initializeOrdersComposition");
    expect(defaultFeature).not.toContain("compositionScopes");
    expect(defaultFeature).not.toContain("useEffect");
    expect(defaultScope).toContain("const compositionScopes = new WeakMap<QueryClient, OrderCompositionScope>();");
    expect(defaultScope).toContain("export function initializeOrdersComposition(queryClient: QueryClient): () => void");
    expect(defaultContent["client/src/features/orders/index.ts"])
      .toContain('export { initializeOrdersComposition } from "@/features/orders/composition/_order-composition-scope.example.js";');
    expect(defaultEventAdapter).toContain('import type { OrderEventListener, OrderEventSubscriber, OrderStatusChangedEvent } from "@/features/orders/application/events/_order-events.types.example.js";\nimport { invalidateOrders');
    expect(defaultEventAdapter).toContain('import type { QueryClient } from "@tanstack/query-core";');
    expect(defaultAppProvider).toContain("useEffect(() =>");
    expect(defaultAppProvider).toContain("initializeOrdersComposition(queryClient)");
    expect(defaultAppProvider).toContain("for (let index = cleanups.length - 1; index >= 0; index -= 1) cleanups[index]()");
  });

  it("orders app-provider imports before features under the derived client source root", () => {
    const content = files(createSeedProject(createClientSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      applications: { client: { kind: "react-client" as const, root: "web/client" } },
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
      architecture,
    })));
    const main = content["web/client/src/app/main.ts"];
    const applicationImport = main.indexOf("@/app/providers/_query-client-provider.example.js");
    const featureImport = main.indexOf("@/features/orders/index.js");
    expect(applicationImport).toBeGreaterThan(-1);
    expect(featureImport).toBeGreaterThan(-1);
    expect(applicationImport).toBeLessThan(featureImport);
    expect(main).toContain('import { ApplicationProviders } from "@/app/providers/_query-client-provider.example.js";');
  });

  it("mirrors every configured import path group for value, type and application imports", () => {
    const valueImports = [
      ["@/components/ui/button.js", 'import { Button } from "@/components/ui/button.js";'],
      ["@/lib/format.js", 'import { format } from "@/lib/format.js";'],
      ["@/features/orders/index.js", 'import { OrdersFeature } from "@/features/orders/index.js";'],
      ["@/runtime/env.js", 'import { runtime } from "@/runtime/env.js";'],
      ["@/domain/order.js", 'import { order } from "@/domain/order.js";'],
      ["@/store/state.js", 'import { state } from "@/store/state.js";'],
      ["@/app/providers.js", 'import { providers } from "@/app/providers.js";'],
      ["@/platform/browser.js", 'import { browser } from "@/platform/browser.js";'],
    ];
    const typeImports = [
      ["@/features/orders/order.types.js", 'import type { Order } from "@/features/orders/order.types.js";'],
      ["@/modules/orders/order.types.js", 'import type { CustomOrder } from "@/modules/orders/order.types.js";'],
      ["react", 'import type { ReactElement } from "react";'],
    ];
    const rendered = renderSeedImportBlock(valueImports, typeImports);
    const rankOrder = ["platform", "app", "store", "domain", "runtime", "features", "lib", "components/ui"]
      .map((name) => rendered.indexOf(`@/${name}/`));
    expect(rankOrder.every((index) => index >= 0)).toBe(true);
    expect(rankOrder).toEqual([...rankOrder].sort((left, right) => left - right));
    expect(rendered.indexOf("@/modules/orders/order.types.js")).toBeGreaterThan(rendered.indexOf("@/components/ui/button.js"));
    expect(rendered.indexOf('import type { CustomOrder }')).toBeLessThan(rendered.indexOf('import type { ReactElement }'));
    expect(rendered).not.toContain('order.types.js";\n\nimport type { ReactElement');

    const mainImports = renderSeedModuleImports(valueImports.map(([, statement]) => statement));
    const mainRankOrder = ["platform", "app", "store", "domain", "runtime", "features", "lib", "components/ui"]
      .map((name) => mainImports.indexOf(`@/${name}/`));
    expect(mainRankOrder).toEqual([...mainRankOrder].sort((left, right) => left - right));
  });
});
