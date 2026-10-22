import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderSeedImportBlock, renderSeedModuleImports } from "#src/architecture/seed-import-order.js";
import { createSeedDesign as createSeedDesignForPaths, createSeedProject, seedRuntimeCatalog, clientTestingCatalog } from "@repoatlas/analyzer/architecture";
import { seedWorkspace as seedWorkspaceForApplication, syncWorkspace } from "@repoatlas/analyzer/workspace";
import { loadConfig } from "@repoatlas/analyzer/config";

const roots = [];
function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-react-seed-"));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const files = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));
// These tests exercise React runtime behavior; path layout is covered by seed-workspace.test.js.
const clientApplication = { client: { kind: "react-client", root: "client" } };
const createSeedDesign = (options = {}) => createSeedDesignForPaths({ applications: clientApplication, ...options });
const seedWorkspace = (root, options = {}) => seedWorkspaceForApplication(root, { applications: clientApplication, ...options });

describe("React runtime seed", () => {
  it("sorts mixed-case configured aliases using the lint convention", () => {
    expect(renderSeedModuleImports([
      'import { OrdersFeature } from "@/Modules/orders/index.js";',
      'import { QueryProvider } from "@/app/providers/query-provider.js";',
    ])).toBe('import { QueryProvider } from "@/app/providers/query-provider.js";\nimport { OrdersFeature } from "@/Modules/orders/index.js";');
  });

  it("always generates React and installs nothing during preview or generation", () => {
    const content = files(createSeedProject(createSeedDesign()));
    expect(content["index.html"]).toContain("client/src/app/main.ts");
    expect(JSON.parse(content["package.json"]).dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
    const root = repository();
    const options = { featureName: "orders" };
    const preview = seedWorkspace(root, { ...options, dryRun: true });
    expect(fs.readdirSync(root)).toEqual([]);
    const generated = seedWorkspace(root, options);
    expect(generated.projection).toEqual(preview.projection);
    expect(fs.existsSync(path.join(root, "node_modules"))).toBe(false);
    for (const entry of generated.projection.filter((entry) => entry.kind === "file")) {
      expect(fs.readFileSync(path.join(root, entry.path), "utf8")).toBe(entry.content);
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    expect(manifest.dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
    expect(manifest.devDependencies).toEqual({ ...seedRuntimeCatalog["react-vite"].devDependencies, ...clientTestingCatalog.devDependencies });
    expect(loadConfig(root).scaffolding.runtime).toBe("react-vite");
    expect(seedWorkspace(root, options).files).toEqual([]);
    fs.writeFileSync(path.join(root, "client/src/app/main.ts"), "// My application\n");
    expect(() => seedWorkspace(root, options)).toThrow("different content");
    expect(fs.readFileSync(path.join(root, "client/src/app/main.ts"), "utf8")).toBe("// My application\n");
  });

  it("persists the generated test root and keeps a first sync from changing its paths", () => {
    const root = repository();
    const { design } = seedWorkspace(root);
    expect(design.paths.tests).toBe("client/tests");
    const configPath = path.join(root, ".repoatlas/config.yaml");
    const before = JSON.parse(fs.readFileSync(configPath, "utf8"));
    syncWorkspace(root);
    expect(loadConfig(root).paths).toMatchObject(before.paths);
    expect(loadConfig(root).testing.roots).toContainEqual({ path: "client/tests/features", ownership: "mirrored" });
  });

  it.each(["flat", "read-write"])("uses resolved roles with %s operations, renamed layers and multiple features", (organization) => {
    const project = createSeedProject(createSeedDesign({
      runtime: "react-vite", featureNames: ["orders", "billing"],
      applications: { client: { kind: "react-client", root: "web/client" } },
      architecture: { layers: { domain: "business", application: "logic", ui: "presentation" },
        decisions: { "use-case-organization": organization } },
    }));
    const content = files(project);
    for (const name of ["billing", "orders"]) {
      expect(content[`web/client/src/features/${name}/business/greeting.ts`]).toContain("normalizeName");
      expect(content[`web/client/src/features/${name}/logic/${organization === "flat" ? "use-cases" : "write"}/greet.ts`])
        .toContain(`@/features/${name}/business/greeting.js`);
      expect(content[`web/client/src/features/${name}/composition/greeting-feature.tsx`])
        .toContain(`@/features/${name}/presentation/components/greeting-form.js`);
      expect(content["web/client/src/app/main.ts"]).toContain(`@/features/${name}/index.js`);
    }
    expect(JSON.parse(content[".repoatlas/config.yaml"]).applications.client.testing.runner).toBe("vitest");
    expect(content["web/client/tests/e2e/greeting.spec.ts"]).toContain("billing greeting");
    expect(project.entries.filter((entry) => entry.templateId === "seed.runtime.react-vite")
      .every((entry) => entry.technical === false && (entry.role === "public-api" || entry.required === false))).toBe(true);
  });

  it.each([
    { runtime: null },
    { runtime: "unknown" },
    { runtime: {} },
    { runtime: "react-vite", paths: { features: "modules" } },
    { runtime: "react-vite", paths: { tests: "client/src/tests" } },
    { runtime: "react-vite", paths: { source: "dist" } },
    { runtime: "react-vite", paths: { tests: "dist" } },
    { runtime: "react-vite", paths: { tests: ".repoatlas/e2e" } },
    { runtime: "react-vite", paths: { source: "tmp" } },
    { runtime: "react-vite", paths: { features: "client/src/node_modules/features" } },
    { runtime: "react-vite", architecture: { layers: { domain: "coverage" } } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "repository.app-main", owner: "repository" }] } },
    { runtime: "react-vite", selection: { excluded: [{ nodeId: "feature.ui-components", owner: "orders" }] } },
  ])("rejects unsupported or contradictory runtime selections before writing: %j", (options) => {
    const root = repository();
    expect(() => seedWorkspace(root, { featureName: "orders", ...options, paths: { source: "src", ...options.paths } })).toThrow();
    expect(fs.readdirSync(root)).toEqual([]);
  });


  it("preserves selected domain examples and required public entrypoint identity", () => {
    const project = createSeedProject(createSeedDesign({ runtime: "react-vite", featureNames: ["orders"],
      selection: { examples: [{ id: "inventory-reservation", owner: "orders" }] },
    }));
    const entry = project.entries.find((item) => item.path === "client/src/features/orders/index.ts");
    expect(entry.content).toContain("reserveStock");
    expect(entry.content).toContain("GreetingFeature");
    expect(entry.required).toBe(true);
    expect(entry.presence).toBe("required");
  });

  it("allows a nested tmp layer while reserving the ignored repository tmp root", () => {
    const content = files(createSeedProject(createSeedDesign({ runtime: "react-vite",
      architecture: { layers: { domain: "tmp" } },
    })));
    expect(content["client/src/features/example/tmp/greeting.ts"]).toContain("normalizeName");
  });

  it("omits optional styling without introducing a dangling import", () => {
    const content = files(createSeedProject(createSeedDesign({ runtime: "react-vite",
      selection: { excluded: [{ nodeId: "repository.global-styles", owner: "repository" }] },
    })));
    expect(content["client/src/shared/ui/globals.css"]).toBeUndefined();
    expect(content["client/src/app/main.ts"]).not.toContain("globals.css");
  });
});

describe("TanStack Query runtime seed", () => {
  const architecture = {
    extensions: { "backend-integration": true, "server-cache": true },
    decisions: { "server-cache-library": "tanstack-query" },
  };

  it("generates a local HTTP orders example within resolved roles and pins its v5 packages", () => {
    const project = createSeedProject(createSeedDesign({
      runtime: "react-vite", featureNames: ["orders"], architecture,
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
    }));
    const content = files(project);
    const manifest = JSON.parse(content["package.json"]);
    expect(manifest.dependencies["@tanstack/query-core"]).toMatch(/^5\./);
    expect(manifest.dependencies["@tanstack/react-query"]).toMatch(/^5\./);
    expect(content["client/src/features/orders/infrastructure/api/cache/orders-queries.ts"]).toContain("ordersQueryKey");
    expect(content["client/src/features/orders/infrastructure/api/list-orders-api.ts"]).toContain("/demo-api/orders/orders");
    expect(content["scripts/orders-demo-api.js"]).toContain("export function ordersDemoApi()");
    expect(content["client/src/app/providers/query-client-provider.tsx"]).toContain("QueryClientProvider");
    expect(content["client/src/app/main.ts"]).not.toContain("@tanstack/react-query");
    expect(content["client/src/app/main.ts"]).toContain("features/orders/index.js");
    expect(content["client/src/features/orders/domain/order.types.ts"]).not.toContain("function nextOrderStatus");
    expect(content["client/src/features/orders/domain/order.ts"]).toContain("nextOrderStatus");
  });

  it("adds selected Query integration to the default React application without enabling its example", () => {
    const foundation = files(createSeedProject(createSeedDesign({ featureNames: ["orders"], architecture })));
    const foundationManifest = JSON.parse(foundation["package.json"]);
    expect(foundationManifest.dependencies).toMatchObject({
      "@tanstack/query-core": expect.stringMatching(/^5\./),
      "@tanstack/react-query": expect.stringMatching(/^5\./),
    });
    expect(JSON.parse(foundation[".repoatlas/knip.json"]).ignoreDependencies).toBeUndefined();
    expect(foundation["client/src/features/orders/infrastructure/api/cache/orders-queries.ts"]).toBeUndefined();
    expect(foundation["client/src/app/providers/query-client-provider.tsx"]).toContain("QueryClientProvider");

    const plain = files(createSeedProject(createSeedDesign({ runtime: "react-vite", featureNames: ["plain"] })));
    expect(JSON.parse(plain["package.json"]).dependencies).toEqual(seedRuntimeCatalog["react-vite"].dependencies);
  });

  it("generates only the integration provider unless its orders example is selected", () => {
    const project = createSeedProject(createSeedDesign({
      runtime: "react-vite", featureNames: ["orders"], architecture,
    }));
    const content = files(project);
    const providerEntry = project.entries.find((entry) => entry.path === "client/src/app/providers/query-client-provider.tsx");
    expect(providerEntry).toMatchObject({
      contentKind: "base",
      required: false,
      presence: "optional",
      templateId: "seed.runtime.tanstack-query.provider",
      reason: { code: "runtime-integration" },
    });
    const manifest = JSON.parse(content["package.json"]);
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

  it("keeps DTO and event contracts local to their concrete custom-layout consumers", () => {
    const project = createSeedProject(createSeedDesign({
      runtime: "react-vite",
      featureNames: ["billing", "orders"],
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
      applications: { client: { kind: "react-client", root: "web/client" } },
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
        layers: { application: "usecases", composition: "wiring", domain: "model", infrastructure: "adapters", ui: "view" },
      },
    }));
    const content = files(project);
    const dtoTypes = content["web/client/src/features/orders/adapters/api/dto/orders.types.ts"];
    const writeApi = content["web/client/src/features/orders/adapters/api/change-order-status-api.ts"];
    const events = content["web/client/src/features/orders/usecases/events/order-events.types.ts"];
    const eventBus = content["web/client/src/features/orders/wiring/cache/order-event-bus.ts"];
    const eventAdapter = content["web/client/src/features/orders/adapters/api/cache/invalidation/invalidate-orders-on-event.ts"];
    const main = content["web/client/src/app/main.ts"];
    const appProvider = content["web/client/src/app/providers/query-client-provider.tsx"];

    expect(dtoTypes).toContain("export interface OrderDto");
    expect(dtoTypes).not.toContain("ChangeOrderStatusDto");
    expect(writeApi).toContain("interface ChangeOrderStatusDto");
    expect(writeApi).not.toContain("export interface ChangeOrderStatusDto");
    expect(events).toContain("export type OrderEventListener = (event: OrderStatusChangedEvent) => Promise<void>");
    expect(eventBus).toContain("export function createOrderEventBus()");
    expect(eventBus).toContain("await Promise.all([...listeners].map((listener) => listener(event)))");
    expect(eventAdapter).toContain("const invalidateOrderCache: OrderEventListener = async (event: OrderStatusChangedEvent)");
    expect(eventAdapter).toContain("await invalidateOrders(queryClient)");

    const valueBoundary = writeApi.indexOf("import type");
    const typeBlock = writeApi.slice(valueBoundary);
    expect(valueBoundary).toBeGreaterThanOrEqual(0);
    expect(typeBlock).toContain("import type { OrderDto }");
    expect(typeBlock).toContain("import type { Order, OrderStatus }");
    expect(typeBlock.indexOf("OrderDto")).toBeLessThan(typeBlock.indexOf("Order, OrderStatus"));
    expect(typeBlock).not.toContain("\n\nimport type");
    const providerImport = main.indexOf("@/app/providers/query-client-provider.js");
    expect(providerImport).toBeGreaterThan(-1);
    expect(providerImport).toBeLessThan(main.indexOf("@/features/billing/index.js"));
    expect(main.indexOf("@/features/billing/index.js")).toBeLessThan(main.indexOf("@/features/orders/index.js"));

    const defaultContent = files(createSeedProject(createSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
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
    })));
    const defaultFeature = defaultContent["client/src/features/orders/composition/orders-feature.tsx"];
    const defaultScope = defaultContent["client/src/features/orders/composition/order-composition-scope.ts"];
    const defaultEventAdapter = defaultContent["client/src/features/orders/infrastructure/api/cache/invalidation/invalidate-orders-on-event.ts"];
    expect(defaultFeature).toContain('import { getOrderCompositionScope } from "@/features/orders/composition/order-composition-scope.js";');
    expect(defaultFeature).not.toContain("initializeOrdersComposition");
    expect(defaultFeature).not.toContain("compositionScopes");
    expect(defaultFeature).not.toContain("useEffect");
    expect(defaultScope).toContain("const compositionScopes = new WeakMap<QueryClient, OrderCompositionScope>();");
    expect(defaultScope).toContain("export function initializeOrdersComposition(queryClient: QueryClient): () => void");
    expect(defaultContent["client/src/features/orders/index.ts"])
      .toContain('export { initializeOrdersComposition } from "@/features/orders/composition/order-composition-scope.js";');
    expect(defaultEventAdapter).toContain('import type { OrderEventListener, OrderEventSubscriber, OrderStatusChangedEvent } from "@/features/orders/application/events/order-events.types.js";\nimport { invalidateOrders');
    expect(defaultEventAdapter).toContain('import type { QueryClient } from "@tanstack/query-core";');
    expect(appProvider).toContain("useEffect(() =>");
    expect(appProvider).toContain("initializeOrders0(queryClient)");
    expect(appProvider).toContain("for (let index = cleanups.length - 1; index >= 0; index -= 1) cleanups[index]()");
  });

  it("orders app-provider imports before features under the derived client source root", () => {
    const content = files(createSeedProject(createSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      applications: { client: { kind: "react-client", root: "web/client" } },
      selection: { examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
      architecture,
    })));
    const main = content["web/client/src/app/main.ts"];
    const applicationImport = main.indexOf("@/app/providers/query-client-provider.js");
    const featureImport = main.indexOf("@/features/orders/index.js");
    expect(applicationImport).toBeGreaterThan(-1);
    expect(featureImport).toBeGreaterThan(-1);
    expect(applicationImport).toBeLessThan(featureImport);
    expect(main).toContain('import { ApplicationProviders as SeedProvider0 } from "@/app/providers/query-client-provider.js";');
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
