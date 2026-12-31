import { loadInstalledAnalyzer } from "./installed-analyzer.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { repositoryModelConfig } from "./repository-model.mjs";

const owners = ["orders", "payments"];
const applicationRoot = "client";
const infrastructure = (owner) => `${applicationRoot}/src/features/${owner}/infrastructure`;
const featureRoot = (owner) => `${applicationRoot}/src/features/${owner}`;

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function run(cli, root, args, accepted = [0, 1]) {
  const result = spawnSync(process.execPath, [cli, ...args, "--format", "json", "--full"], {
    cwd: root, encoding: "utf8", timeout: Number(process.env.MONOATLAS_ACCEPTANCE_TIMEOUT_MS ?? 300_000), maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, CI: "1", NO_COLOR: "1", npm_config_audit: "false", npm_config_fund: "false" },
  });
  if (result.error) throw result.error;
  assert.ok(accepted.includes(result.status), `${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  try { return JSON.parse(result.stdout); }
  catch (error) { throw new Error(`Expected JSON from ${args.join(" ")}: ${result.stdout}\n${result.stderr}`, { cause: error }); }
}

function sourceFiles(root, owner, { consumers }) {
  const infra = infrastructure(owner);
  const resource = owner === "orders" ? "Orders" : "Payments";
  write(root, `${applicationRoot}/src/shared/http/_fetch-json.example.ts`, `
    export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
      const response = await fetch(url, init);
      return await response.json() as T;
    }
  `);
  write(root, `${infra}/api/${owner}-api.ts`, `
    import { fetchJson } from "../../../../shared/http/_fetch-json.example.js";
    export const ${owner}Api = { list: (signal?: AbortSignal) => fetchJson("/demo-api/${owner}/${owner}", { signal }) };
  `);
  write(root, `${infra}/api/cache/${owner}-queries.ts`, `export const ${owner}QueryKey = ["${owner}"] as const;`);
  write(root, `${infra}/api/cache/invalidate-${owner}.ts`, `
    import type { QueryClient } from "@tanstack/react-query";
    import { ${owner}QueryKey } from "./${owner}-queries.js";
    export function invalidate${resource}(client: Pick<QueryClient, "invalidateQueries">) {
      return client.invalidateQueries({ queryKey: ${owner}QueryKey });
    }
  `);
  write(root, `${featureRoot(owner)}/composition/${owner}-query-options.ts`, `
    import { ${owner}QueryKey } from "../infrastructure/api/cache/${owner}-queries.js";
    ${consumers ? `import { ${owner}Api } from "../infrastructure/api/${owner}-api.js";` : ""}
    export function ${owner}QueryOptions() {
      return { queryKey: ${owner}QueryKey, queryFn: ${consumers
        ? `({ signal }: { signal: AbortSignal }) => ${owner}Api.list(signal)`
        : "async () => []"} };
    }
  `);
  write(root, `${featureRoot(owner)}/application/list-${owner}.ts`, `
    export interface ${resource}Api { list(signal?: AbortSignal): Promise<unknown>; }
    export function list${resource}(api: ${resource}Api, signal?: AbortSignal) { return api.list(signal); }
  `);
  write(root, `${featureRoot(owner)}/application/state/workflows/${owner}-workflow.ts`, `
    import { createMachine } from "xstate";
    export const ${owner}Workflow = createMachine({
      initial: "idle",
      states: { idle: { on: { START: "running" } }, running: {} },
    });
  `);
  if (!consumers) return;
  write(root, `${featureRoot(owner)}/ui/${owner}-panel.tsx`, `
    import { useQuery, useQueryClient } from "@tanstack/react-query";
    import { ${owner}QueryOptions } from "../composition/${owner}-query-options.js";
    import { invalidate${resource} } from "../infrastructure/api/cache/invalidate-${owner}.js";
    export function ${resource}Panel() {
      const queryClient = useQueryClient();
      const query = useQuery(${owner}QueryOptions());
      const refresh = () => invalidate${resource}(queryClient);
      return { query, refresh };
    }
  `);
  write(root, `${featureRoot(owner)}/composition/${owner}-workflow.ts`, `
    import { createActor } from "xstate";
    import { ${owner}Workflow } from "../application/state/workflows/${owner}-workflow.js";
    export const actor = createActor(${owner}Workflow);
    actor.start();
  `);
}

function indirectTransport(root, owner) {
  write(root, `${applicationRoot}/src/shared/http/client.ts`, `
    export function httpRequest(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
      return fetch(input, init);
    }
  `);
  write(root, `${infrastructure(owner)}/api/${owner}-api.ts`, `
    import { httpRequest } from "../../../../shared/http/client.js";
    const endpoint = "/demo-api/${owner}/${owner}";
    function request(url: string, signal?: AbortSignal, fetcher?: typeof fetch) {
      return fetcher ? fetcher(url, { signal }) : httpRequest(url, { signal });
    }
    export const ${owner}Api = { list: (signal?: AbortSignal) => request(endpoint, signal) };
  `);
}

function architectureInput(materializeArchitecture, owner, cacheLibrary) {
  return materializeArchitecture({
    version: 2,
    extensions: { "backend-integration": true, "server-cache": true, "workflow-state": true },
    decisions: { "server-cache-library": cacheLibrary, "workflow-engine": "xstate" },
  }, { featureNames: owner });
}

function configure(model, authorRepositoryConfiguration, materializeArchitecture, { exception = false, cacheLibrary = "tanstack-query" } = {}) {
  for (const name of ["eslint", "typecheck", "knip"]) if (model.tooling.tools?.[name]) model.tooling.tools[name].enabled = false;
  model.tooling.typescript.projects = [`${applicationRoot}/tsconfig.json`];
  model.workspaces.client = { root: applicationRoot, manifest: `${applicationRoot}/package.json` };
  model.applications.client = {
    workspaceId: "client",
    profile: { id: "react-client", version: 1 },
    units: owners,
    architecture: architectureInput(materializeArchitecture, owners, cacheLibrary),
    testing: null,
    scaffolding: null,
    rules: {},
  };
  model.packages = {};
  model.unmanaged = {};
  model.tooling.rules["API-032"] = {
    enabled: true,
    severity: "error",
    options: {},
    exceptions: exception ? [`${infrastructure("orders")}/api/cache`] : [],
  };
  return authorRepositoryConfiguration(model);
}

function check(cli, root) {
  const report = run(cli, root, ["lint", "--checks-only"]);
  assert.deepEqual(report.errors, [], JSON.stringify(report.errors));
  return report;
}

function findingsFor(report, owner) {
  const prefix = featureRoot(owner);
  return report.diagnostics.filter(({ location }) => location?.file === prefix || location?.file?.startsWith(`${prefix}/`));
}

/** Prove D06, D07 and D05 realization in the installed analyzer/CLI consumer. */
export async function verifyRealizedIntegrations({ installer, cli, install }) {
  assert.ok(path.isAbsolute(installer), "installed analyzer directory is required");
  assert.ok(fs.existsSync(cli), "installed CLI path is required");
  assert.equal(typeof install, "function", "the coordinated installed-consumer installer is required");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-realized-integrations-"));
  try {
    const architecture = await loadInstalledAnalyzer(installer, "@monoatlas/analyzer/architecture");
    const root = path.join(scratch, "consumer");
    fs.mkdirSync(root, { recursive: true });
    write(root, "package.json", JSON.stringify({ name: "realized-integrations-consumer", private: true, type: "module", workspaces: [applicationRoot] }));
    write(root, `${applicationRoot}/package.json`, JSON.stringify({ name: "@example/client", private: true, type: "module",
      dependencies: {
        "@tanstack/react-query": "5.104.5", "@typescript/native": "npm:typescript@7.0.2", react: "19.3.1", xstate: "5.33.3",
      } }));
    write(root, `${applicationRoot}/tsconfig.json`, JSON.stringify({ include: ["src"] }));
    write(root, `${applicationRoot}/src/noop.ts`, "export {};\n");
    write(root, ".monoatlas/tsconfig.json", JSON.stringify({ files: ["noop.ts"] }));
    write(root, ".monoatlas/noop.ts", "export {};\n");
    const base = repositoryModelConfig({
      apps: [{ id: "client", workspaceId: "client", root: applicationRoot, units: owners }],
      servers: [], packages: [], unmanaged: [],
    });
    await install(root);

    const saveConfig = (options) => write(root, ".monoatlas/config.yaml", JSON.stringify(configure(
      structuredClone(base), architecture.authorRepositoryConfiguration, architecture.materializeArchitecture, options), null, 2));

    saveConfig();
    const absent = check(cli, root);
    for (const owner of owners) {
      const ownerFindings = findingsFor(absent, owner);
      for (const id of ["API-029", "API-031", "STATE-020"]) {
        const finding = ownerFindings.find(({ ruleId }) => ruleId === id);
        assert.ok(finding, `${owner} should report missing ${id}: ${JSON.stringify(ownerFindings)}`);
        const expected = id === "API-029" ? `${infrastructure(owner)}/api`
          : id === "API-031" ? `${infrastructure(owner)}/api/cache`
            : `${featureRoot(owner)}/application/state/workflows`;
        assert.equal(finding.location.file, expected, `${id} must point to the owner’s configured path`);
      }
      assert.equal(ownerFindings.some(({ ruleId }) => ["API-030", "API-032", "STATE-021"].includes(ruleId)), false,
        `${owner} has no use obligation when no owned definition exists`);
    }

    for (const owner of owners) sourceFiles(root, owner, { consumers: false });
    const noUse = check(cli, root);
    for (const id of ["API-029", "STATE-020"]) {
      assert.equal(findingsFor(noUse, "orders").some(({ ruleId }) => ruleId === id), false, `${id} definition should be recognized`);
    }
    assert.ok(findingsFor(noUse, "orders").some(({ ruleId }) => ruleId === "API-031"),
      `API-031 must reject a cache definition without an owned API link: ${JSON.stringify(findingsFor(noUse, "orders"))}`);
    assert.equal(findingsFor(noUse, "orders").some(({ ruleId }) => ruleId === "API-032"), false,
      "an unlinked cache definition does not create an API-032 use obligation");
    assert.ok(findingsFor(noUse, "orders").some(({ ruleId }) => ruleId === "STATE-021"),
      `STATE-021 must reject a workflow definition without production use: ${JSON.stringify(findingsFor(noUse, "orders"))}`);
    assert.ok(findingsFor(noUse, "orders").some(({ ruleId }) => ruleId === "API-030"),
      `backend definition without an operation call must retain API-030: ${JSON.stringify(findingsFor(noUse, "orders"))}`);

    sourceFiles(root, "orders", { consumers: true });
    const positive = check(cli, root);
    assert.equal(findingsFor(positive, "orders").some(({ ruleId }) =>
      ["API-029", "API-030", "API-031", "API-032", "STATE-020", "STATE-021"].includes(ruleId)), false,
    "orders definition and use evidence must stay with its exact owner");
    for (const id of ["API-030", "API-031", "STATE-021"]) {
      assert.ok(findingsFor(positive, "payments").some(({ ruleId }) => ruleId === id),
        `orders production use must not satisfy payments ${id}`);
    }
    assert.equal(findingsFor(positive, "payments").some(({ ruleId }) => ruleId === "API-032"), false,
      "unlinked payments cache definitions do not create an API-032 use obligation");
    const apiFile = `${infrastructure("orders")}/api/orders-api.ts`;
    const inspection = run(cli, root, ["inspect", apiFile]);
    assert.ok(JSON.stringify(inspection).includes(apiFile), "inspection must preserve the selected owned source path");
    assert.ok(JSON.stringify(inspection).includes("API-029"), "inspection must include the installed realization rule application");

    indirectTransport(root, "orders");
    const indirect = check(cli, root);
    assert.equal(findingsFor(indirect, "orders").some(({ ruleId }) => ["API-029", "API-030"].includes(ruleId)), false,
      "a consumed operation forwarding its endpoint through a local helper to httpRequest satisfies backend realization");

    write(root, `${featureRoot("orders")}/composition/orders-query-options.ts`, `
      import { ordersQueryKey } from "../infrastructure/api/cache/orders-queries.js";
      import { ordersApi } from "../infrastructure/api/orders-api.js";
      export function ordersQueryOptions() { return { queryKey: ordersQueryKey, queryFn: async () => [] }; }
    `);
    const disconnected = check(cli, root);
    assert.equal(findingsFor(disconnected, "orders").some(({ ruleId }) => ruleId === "API-029"), false,
      "the indirect transport remains a definition when its consumer is disconnected");
    assert.ok(findingsFor(disconnected, "orders").some(({ ruleId }) => ruleId === "API-030"),
      "an import without an operation call does not satisfy backend use");

    sourceFiles(root, "orders", { consumers: true });
    write(root, apiFile, `
      import { httpRequest } from "../../../../shared/http/client.js";
      export const ordersApi = { list: (httpRequest: (url: string) => unknown) => httpRequest("/demo-api/orders/orders") };
    `);
    const shadowed = check(cli, root);
    assert.ok(findingsFor(shadowed, "orders").some(({ ruleId }) => ruleId === "API-029"),
      "a shadowed transport import is not a backend definition");
    const contract = `${applicationRoot}/src/shared/http/client.types.ts`;
    write(root, contract, "export interface ApiClient { request<T>(path: string): Promise<T> }");
    write(root, apiFile, `
      import type { ApiClient as Client } from "../../../../shared/http/client.types.js";
      export function ordersApi(api: Client, id: string) {
        const base = "/companies/" + encodeURIComponent(id);
        return { list: () => api.request<string[]>(base + "/orders") };
      }
    `);
    write(root, `${featureRoot("orders")}/composition/orders-query-options.ts`, `
      import { ordersApi } from "../infrastructure/api/orders-api.js";
      export function ordersQueryOptions() {
        return ordersApi({ request: async <T>() => [] as unknown as T }, "42").list();
      }
    `);
    const localOnly = check(cli, root);
    assert.ok(findingsFor(localOnly, "orders").some(({ ruleId }) => ruleId === "API-029"),
      "matching a shared HTTP type while calling a local stub provides no transport evidence");
    assert.ok(localOnly.execution.records.some((r) => r.ruleId === "API-030" && r.owner.unitId === "orders" &&
      r.status === "not-applicable"), "a local stub supplies no owned backend operation for the use check");
    fs.unlinkSync(path.join(root, contract));
    sourceFiles(root, "orders", { consumers: true });
    indirectTransport(root, "orders");

    write(root, `${featureRoot("orders")}/application/state/workflows/orders-workflow.ts`, `
      import { createMachine } from "xstate";
      export function createOrdersWorkflow(port: { load(): void }) {
        return createMachine({ initial: "idle", states: { idle: { on: { START: "running" } }, running: {} } });
      }
    `);
    write(root, `${featureRoot("orders")}/composition/orders-workflow.ts`, `
      import { createActor } from "xstate";
      import { createOrdersWorkflow } from "../application/state/workflows/orders-workflow.js";
      const port = { load() {} };
      createActor(createOrdersWorkflow(port), { input: {} }).start();
    `);
    const factoryWorkflow = check(cli, root);
    assert.equal(findingsFor(factoryWorkflow, "orders").some(({ ruleId }) => ["STATE-020", "STATE-021"].includes(ruleId)), false,
      "a started actor using a named machine factory and input realizes the workflow");

    // Both query recipes retain their API relationship when their callers are removed.
    sourceFiles(root, "payments", { consumers: true });
    for (const owner of owners) {
      fs.rmSync(path.join(root, `${featureRoot(owner)}/ui/${owner}-panel.tsx`), { force: true });
      fs.rmSync(path.join(root, `${featureRoot(owner)}/composition/${owner}-workflow.ts`), { force: true });
    }
    saveConfig();
    const linkedUnused = check(cli, root);
    const linkedUnusedFindings = findingsFor(linkedUnused, "orders");
    assert.equal(linkedUnusedFindings.some(({ ruleId }) => ruleId === "API-031"), false,
      "a linked cache definition remains present even when its production consumer is removed");
    assert.ok(linkedUnusedFindings.some(({ ruleId }) => ruleId === "API-032"),
      "a linked cache definition without a production consumer reports API-032");

    saveConfig({ exception: true });
    const excepted = check(cli, root);
    const orderFindings = findingsFor(excepted, "orders");
    assert.equal(orderFindings.some(({ ruleId }) => ruleId === "API-031"), false,
      "the linked cache definition remains recognized under the scoped API-032 exception");
    assert.equal(orderFindings.some(({ ruleId }) => ruleId === "API-032"), false, "scoped API-032 exception should suppress only its cache path");
    assert.ok(orderFindings.some(({ ruleId }) => ruleId === "STATE-021"), "same-path workflow use remains active");
    assert.ok(findingsFor(excepted, "payments").some(({ ruleId }) => ruleId === "API-032"),
      "orders exception must not suppress the other owner’s API-032 finding");

    saveConfig({ cacheLibrary: "none" });
    write(root, `${infrastructure("orders")}/api/cache/local-resource.ts`, `
      import { ordersApi as remote } from "../orders-api.js";
      const entries = new Map<string, ReturnType<typeof remote.list>>();
      export function lookup(key: string) {
        const existing = entries.get(key);
        if (existing) return existing;
        const response = remote.list();
        entries.set(key, response);
        return response;
      }
    `);
    write(root, `${featureRoot("orders")}/composition/local-resource.ts`, `
      import { lookup as resolve } from "../infrastructure/api/cache/local-resource.js";
      export function boot() { return resolve("orders"); }
    `);
    const custom = check(cli, root);
    const customRules = custom.execution.records.filter(({ ruleId, owner, evidence }) =>
      ["API-031", "API-032"].includes(ruleId) && owner?.unitId === "orders" && evidence?.assessment?.outcome === "satisfied");
    assert.deepEqual(customRules.map(({ ruleId }) => ruleId).sort(), ["API-031", "API-032"],
      "the installed analyzer must recognize a used role-owned cache with no managed library");
    return { checks: ["API-029", "API-030", "API-031", "API-032", "STATE-020", "STATE-021"], status: "passed" };
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
