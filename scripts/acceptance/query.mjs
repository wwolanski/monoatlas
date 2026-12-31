import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assignIsolatedPlaywrightPort } from "./fixtures/playwright-port.mjs";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";
import { packageArchive } from "./package-archive.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-query-acceptance-"));
let consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
fs.mkdirSync(consumer);
let passed = false;

function run(executable, args, cwd = consumer, status = 0, timeout = 240_000) {
  const result = spawnSync(executable, args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024,
    timeout, env: { ...process.env, CI: "1", NO_COLOR: "1" } });
  if (result.error) throw result.error;
  assert.equal(result.status, status,
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

const installedCli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
let cli = path.join(repository, "packages/cli/bin/matlas.js");
function command(args, status = 0) {
  return JSON.parse(run(process.execPath, [cli, ...args, "--format", "json", "--full"], consumer, status));
}
function check(status = 0) {
  const result = command(["check"], status);
  assert.deepEqual(result.errors, []);
  return result;
}
function clean(projections, { additionalParticipantFiles = [] } = {}) {
  const result = check();
  assertSeedProviderOutcome(result, { root: consumer, projections, additionalParticipantFiles });
  return result;
}
function write(relative, contents) {
  const target = path.join(consumer, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents);
}
function walk(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(filename) : [filename];
  });
}

try {
  run("git", ["init", "--quiet"]);
  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);

  const installedModules = path.join(consumer, "node_modules");
  const { createSeedDesign } = await import("@monoatlas/analyzer/architecture");
  const matrixValues = {
    "http-client": ["shared", "feature"],
    "use-case-organization": ["flat", "read-write"],
    "api-operations": ["flat", "read-write"],
    "api-contracts": ["colocated", "dto"],
    "cache-invalidation": ["colocated", "events"],
  };

  const design = createSeedDesign({
    runtime: "react-vite",
    featureNames: ["orders"],
    architecture: {
      extensions: { "backend-integration": true, "server-cache": true },
      decisions: { "server-cache-library": "tanstack-query" },
    },
    selection: { starters: true, examples: [{ id: "tanstack-query-orders", owner: "orders" }] },
  });
  write("design.json", `${JSON.stringify(design, null, 2)}\n`);
  const consumerSeed = command(["seed", "--design", "design.json"]);
  await assignIsolatedPlaywrightPort(path.join(consumer, design.applications.client.root));
  assert.equal(fs.existsSync(installedModules), false);

  // Install the packed analyzer and CLI, then resolve dependencies only from this consumer.
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs]);
  cli = installedCli;
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const { createSeedDesign: createInstalledSeedDesign, createSeedProject: createInstalledSeedProject } = await import(pathToFileURL(
    consumerRequire.resolve("@monoatlas/analyzer/architecture")).href);

  const queryArchitecture = {
    extensions: { "backend-integration": true, "server-cache": true },
    decisions: { "server-cache-library": "tanstack-query" },
  };
  const materialize = (project, directory) => {
    fs.mkdirSync(directory, { recursive: true });
    for (const entry of project.entries) {
      const filename = path.join(directory, entry.path);
      if (entry.kind === "directory") {
        fs.mkdirSync(filename, { recursive: true });
        continue;
      }
      if (entry.kind === "file") {
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, entry.content);
      }
    }
    fs.symlinkSync(installedModules, path.join(directory, "node_modules"), "junction");
    run("git", ["init", "--quiet"], directory);
  };
  const checkProject = (directory, project, { additionalDiagnosticKeys = [], status = 0 } = {}) => {
    const result = JSON.parse(run(process.execPath, [installedCli, "check", "--format", "json", "--full"], directory, status));
    assertSeedProviderOutcome(result, { root: directory, projections: [project.entries], additionalDiagnosticKeys });
  };

  const noDemo = createInstalledSeedProject(createInstalledSeedDesign({
    featureNames: ["query-only"], architecture: queryArchitecture, selection: { starters: true },
  }));
  const noDemoProvider = noDemo.entries.find((entry) => entry.path === "client/src/app/providers/query-client-provider.tsx");
  assert.equal(noDemoProvider?.contentKind, "starter");
  assert.equal(noDemoProvider?.required, false);
  assert.equal(noDemoProvider?.presence, "optional");
  assert.equal(noDemoProvider?.templateId, "seed.runtime.tanstack-query.provider");
  assert.equal(noDemoProvider?.reason.code, "runtime-starter");
  const noDemoFiles = Object.fromEntries(noDemo.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
  const noDemoDependencies = JSON.parse(noDemoFiles["client/package.json"]).dependencies;
  assert.ok(noDemoDependencies["@tanstack/query-core"]);
  assert.ok(noDemoDependencies["@tanstack/react-query"]);
  assert.match(noDemoFiles["client/src/app/providers/query-client-provider.tsx"], /new QueryClient\(\)/);
  assert.match(noDemoFiles["client/src/app/providers/query-client-provider.tsx"], /from "@tanstack\/query-core"/);
  assert.match(noDemoFiles["client/src/app/providers/query-client-provider.tsx"], /from "@tanstack\/react-query"/);
  assert.match(noDemoFiles["client/src/app/main.ts"], /ApplicationProviders/);
  assert.doesNotMatch(noDemoFiles["client/src/app/main.ts"], /OrdersFeature/);
  assert.equal(noDemoFiles["scripts/_orders-demo-api.example.js"], undefined);
  assert.equal(noDemoFiles["client/src/features/query-only/infrastructure/api/cache/orders-queries.ts"], undefined);
  const noDemoDirectory = path.join(scratch, "query-no-demo");
  materialize(noDemo, noDemoDirectory);
  run(npm, ["run", "build"], noDemoDirectory);
  checkProject(noDemoDirectory, noDemo, { status: 1, additionalDiagnosticKeys: [
    "client/src/features/query-only/infrastructure/api:API-029",
    "client/src/features/query-only/infrastructure/api/cache:API-031",
  ] });
  console.log("PASS active Query integration without the Orders demo reports only the exact missing transport and cache definitions");

  const libraryPlanningProject = createInstalledSeedProject(createInstalledSeedDesign({ featureNames: ["orders"] }));
  const libraryPlanningDirectory = path.join(scratch, "query-library-planner");
  materialize(libraryPlanningProject, libraryPlanningDirectory);
  fs.writeFileSync(path.join(libraryPlanningDirectory, "configure-library.request.json"), `${JSON.stringify({
    kind: "configure-library",
    scope: { kind: "application", applicationId: "client" },
    feature: "orders",
    extensions: { "backend-integration": true, "server-cache": true },
    decisions: { "server-cache-library": "tanstack-query" },
  }, null, 2)}\n`);
  const libraryPlan = JSON.parse(run(process.execPath, [installedCli, "plan", "configure-library.request.json",
    "--save", "configure-library.plan.json", "--format", "json", "--full"], libraryPlanningDirectory));
  assert.equal(libraryPlan.status, "requires-work");
  assert.equal(libraryPlan.scope.application, "client",
    "the installed library planner must report the explicitly selected application");
  assert.deepEqual(libraryPlan.change.scope, { kind: "application", applicationId: "client" });
  assert.equal(JSON.parse(run(process.execPath, [installedCli, "validate-plan", "configure-library.plan.json",
    "--format", "json", "--full"], libraryPlanningDirectory)).valid, true);
  assert.equal(JSON.parse(run(process.execPath, [installedCli, "apply", "configure-library.plan.json", "--dry-run",
    "--format", "json", "--full"], libraryPlanningDirectory)).status, "dry-run");
  console.log("PASS installed configure-library planning retains explicit application scope");

  let matrixFeatureCount = 0;
  for (const httpClient of matrixValues["http-client"]) {
    const featureNames = [];
    const features = {};
    for (const useCaseOrganization of matrixValues["use-case-organization"]) {
      for (const apiOperations of matrixValues["api-operations"]) {
        for (const apiContracts of matrixValues["api-contracts"]) {
          for (const cacheInvalidation of matrixValues["cache-invalidation"]) {
            const owner = `matrix-${matrixFeatureCount.toString(16).padStart(2, "0")}`;
            matrixFeatureCount += 1;
            featureNames.push(owner);
            features[owner] = { decisions: {
              "use-case-organization": useCaseOrganization,
              "api-operations": apiOperations,
              "api-contracts": apiContracts,
              "cache-invalidation": cacheInvalidation,
            } };
          }
        }
      }
    }
    const examples = featureNames.map((owner) => ({ id: "tanstack-query-orders", owner }));
    const project = createInstalledSeedProject(createInstalledSeedDesign({
      runtime: "react-vite", featureNames, architecture: {
        ...queryArchitecture,
        decisions: { ...queryArchitecture.decisions, "http-client": httpClient },
        features,
      }, selection: { examples },
    }));
    const generated = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
      .map((entry) => [entry.path, entry.content]));
    for (const owner of featureNames) {
      const featureRoot = `client/src/features/${owner}`;
      assert.ok(generated[`client/tests/e2e/_${owner}-orders.example.e2e.test.ts`],
        "generated Playwright journeys belong under the Vitest-excluded E2E root");
      assert.equal(generated[`client/tests/${owner}-orders.e2e.test.ts`], undefined);
      const choice = features[owner].decisions;
      const exampleSource = (artifact, pathHint = "") => project.entries.find((entry) => entry.exampleSet === "tanstack-query-orders" &&
        entry.owner === owner && entry.path.startsWith(featureRoot) && entry.path.includes(pathHint) &&
        entry.path.includes(`_${artifact}.example.`))?.content;
      const queryCore = exampleSource("orders-queries", "/infrastructure/api/cache/");
      const queryOptions = exampleSource("orders-query-options", "/composition/");
      const apiAdapter = exampleSource("orders-api", "/infrastructure/api/");
      assert.ok(queryCore, "Query Core keys should remain in the infrastructure cache");
      assert.ok(queryCore.includes(`"orders", "${owner}"`),
        "the feature-owned cache key should retain its owner scope");
      assert.ok(queryOptions, "React Query options should belong to composition");
      assert.ok(queryOptions.includes("listOrders(ordersApi, signal)"),
        "composition should bind the use case to the selected outbound adapter");
      assert.ok(queryOptions.includes("ordersQueryKey"),
        "composition should use the stable Query Core key");
      assert.ok(apiAdapter, "the selected API adapter should be generated");
      assert.match(apiAdapter, /export const ordersApi: OrdersPort/,
        "the API-local adapter should implement the selected application port");
      for (const apiArtifact of ["list-orders-api", "change-order-status-api"]) {
        const apiOperation = exampleSource(apiArtifact, "/infrastructure/api/");
        assert.ok(apiOperation, `${apiArtifact} should remain a technical API operation`);
        assert.doesNotMatch(apiOperation, /from ["'][^"']*application\//,
          `${apiArtifact} should not depend on application implementation paths`);
      }
      assert.ok(exampleSource("list-orders"));
      assert.ok(exampleSource("change-order-status"));
      assert.equal(Boolean(exampleSource("orders.types", "/infrastructure/api/dto/")), choice["api-contracts"] === "dto");
      assert.equal(Boolean(exampleSource("order-events.types", "/application/events/")), choice["cache-invalidation"] === "events");
      assert.equal(Boolean(exampleSource("order-composition-scope")), choice["cache-invalidation"] === "events");
    }
    assert.equal(featureNames.length, 16);
    const matrixDirectory = path.join(scratch, `matrix-${httpClient}`);
    materialize(project, matrixDirectory);
    run(npm, ["run", "build"], matrixDirectory);
    checkProject(matrixDirectory, project);
    console.log(`PASS generated ${httpClient} HTTP consumer builds and checks all 16 application/API/DTO/invalidation combinations`);
  }
  assert.equal(matrixFeatureCount, 32);

  clean([consumerSeed.projection]);
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  console.log("PASS installed consumer seeds the orders query flow; dependencies install explicitly; build/tests pass and check has only expected seed placeholder warnings");

  const source = walk(path.join(consumer, "client/src/features/orders"));
  const queryModule = source.find((filename) => /_orders-queries\.example\.[cm]?[jt]sx?$/.test(filename));
  const optionsModule = source.find((filename) => /_orders-query-options\.example\.[cm]?[jt]sx?$/.test(filename));
  const panel = source.find((filename) => /_order-list\.example\.tsx$/.test(filename));
  assert.ok(queryModule, "seed should include the feature's TanStack Query definitions");
  assert.ok(optionsModule, "seed should include React Query options in composition");
  assert.ok(panel, "seed should include the orders UI panel");
  const queryText = fs.readFileSync(queryModule, "utf8");
  assert.match(queryText, /ordersQueryKey/);
  const optionsText = fs.readFileSync(optionsModule, "utf8");
  assert.match(optionsText, /queryKey: typeof ordersQueryKey/);
  assert.match(optionsText, /listOrders\(ordersApi, signal\)/);
  const featureText = source.map((filename) => fs.readFileSync(filename, "utf8")).join("\n");
  assert.match(featureText, /useQuery/);
  assert.match(featureText, /useMutation/);
  assert.match(featureText, /invalidateQueries/);
  const apiFile = source.find((filename) => /\/infrastructure\/api\/_orders-api\.example\.ts$/.test(filename));
  assert.ok(apiFile, "seed should include the HTTP orders API adapter");
  const readApi = source.find((filename) => /\/infrastructure\/api\/_list-orders-api\.example\.ts$/.test(filename));
  const writeApi = source.find((filename) => /\/infrastructure\/api\/_change-order-status-api\.example\.ts$/.test(filename));
  assert.ok(readApi, "seed should include a list API adapter");
  assert.ok(writeApi, "seed should include a status mutation API adapter");
  assert.match(featureText, /fetch(?:Json)?\s*\(/);
  console.log("PASS generated list/status mutation uses the HTTP API and awaits query invalidation");

  const forbidden = path.relative(consumer, path.join(consumer,
    "client/src/features/orders/domain/forbidden-query.ts"));
  write(forbidden, 'import { useQuery } from "@tanstack/react-query";\nvoid useQuery;\n');
  let result = check(1);
  assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-025" && location?.file === forbidden),
    "TanStack Query imports outside an allowed role should report BOUNDARY-025");
  fs.rmSync(path.join(consumer, forbidden));
  clean([consumerSeed.projection]);
  console.log("PASS BOUNDARY-025 detects a misplaced TanStack Query import");

  const repositoryManifest = fs.readFileSync(path.join(consumer, "package.json"), "utf8");
  const manifestPath = path.join(consumer, "client/package.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const dependencies = manifest.dependencies;
  const queryRange = dependencies?.["@tanstack/react-query"];
  assert.ok(queryRange, "generated manifest should declare @tanstack/react-query");
  delete dependencies["@tanstack/react-query"];
  write("client/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  result = check(1);
  assert.ok(result.diagnostics.some(({ ruleId, message }) => ruleId === "DEPS-008" && message.includes("@tanstack/react-query")),
    "DEPS-008 should report a missing declared TanStack dependency");
  manifest.dependencies = dependencies;
  manifest.dependencies["@tanstack/react-query"] = "^4.0.0";
  write("client/package.json", `${JSON.stringify(manifest, null, 2)}\n`);
  result = command(["check"], 1);
  assert.deepEqual(result.errors.map(({ stage, code, field, specifier, message }) =>
    ({ stage, code, field, specifier, message })).sort((left, right) => left.field.localeCompare(right.field)), [
    "client/src/app/providers/_query-client-provider.example.tsx",
    "client/src/features/orders/composition/_orders-feature.example.tsx",
  ].map((field) => ({ stage: "workspace-resolver", code: "unresolved", field,
    specifier: "@tanstack/react-query", message: `Installed @tanstack/react-query@${queryRange} does not satisfy ^4.0.0.` })),
  "only the two known Query imports should reject the incompatible installed dependency");
  assert.ok(result.diagnostics.some(({ ruleId, message }) => ruleId === "DEPS-010" &&
    message.includes("@tanstack/react-query") && /4\.0\.0/.test(message)),
  "DEPS-010 should report an unsupported declared TanStack version");
  write("client/package.json", `${JSON.stringify({ ...manifest,
    dependencies: { ...manifest.dependencies, "@tanstack/react-query": queryRange } }, null, 2)}\n`);
  assert.equal(fs.readFileSync(path.join(consumer, "package.json"), "utf8"), repositoryManifest);
  clean([consumerSeed.projection]);
  console.log("PASS DEPS-008 and DEPS-010 identify missing and unsupported TanStack Query declarations");

  const apiRoot = path.dirname(apiFile);
  const relative = (filename) => path.relative(consumer, filename).split(path.sep).join("/");
  const apiRelative = path.relative(consumer, apiRoot).split(path.sep).join("/");
  write("organize-api.request.json", JSON.stringify({ kind: "organize-api", feature: "orders",
    scope: { kind: "application", applicationId: "client" },
    decisions: { "api-operations": "read-write" }, moves: [
      { from: relative(readApi), to: `${apiRelative}/read/list-orders-api.ts` },
      { from: relative(writeApi), to: `${apiRelative}/write/change-order-status-api.ts` },
    ] }));
  const plan = command(["plan", "organize-api.request.json", "--save", "organize-api.plan.json"]);
  assert.equal(plan.status, "reviewable");
  const gatewayUpdate = plan.operations.find((operation) =>
    operation.kind === "update-file" && operation.path === relative(apiFile));
  assert.ok(gatewayUpdate, "plan should update the gateway imports after both explicit moves");
  assert.ok(gatewayUpdate.contents.indexOf("/read/list-orders-api.js") <
    gatewayUpdate.contents.indexOf("/write/change-order-status-api.js"),
  "reviewable plan contents should preserve the configured import order after moving the adapters");
  assert.ok(plan.limitations.some((limitation) => limitation.code === "import-initialization-order-review"),
    "plan should disclose that reordering static imports may change module initialization order");
  const movedPaths = new Map(plan.operations.filter(({ kind }) => kind === "move-file")
    .map(({ path: source, to }) => [source, to]));
  for (const source of movedPaths.keys()) {
    assert.ok(consumerSeed.projection.some((entry) => entry.path === source),
      `planned move source ${source} must come from the known seed projection`);
  }
  const organizedProjection = consumerSeed.projection.map((entry) => movedPaths.has(entry.path)
    ? { ...entry, path: movedPaths.get(entry.path) }
    : entry);
  assert.equal(command(["validate-plan", "organize-api.plan.json"]).valid, true);
  assert.equal(command(["apply", "organize-api.plan.json"]).ok, true);
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  clean([organizedProjection]);
  write(forbidden, 'import { useQuery } from "@tanstack/react-query";\nvoid useQuery;\n');
  const uiImportViolation = "client/src/features/orders/ui/components/forbidden-infrastructure.ts";
  write(uiImportViolation, 'import * as forbidden from "@/features/orders/infrastructure/api/read/list-orders-api.js";\nvoid forbidden;\n');
  result = check(1);
  assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-025" && location?.file === forbidden),
    "BOUNDARY-025 should remain active after API organization");
  assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-006" && location?.file === uiImportViolation),
    "BOUNDARY-006 should continue to block UI imports from the moved infrastructure API");
  fs.rmSync(path.join(consumer, forbidden));
  fs.rmSync(path.join(consumer, uiImportViolation));
  clean([organizedProjection]);
  console.log("PASS explicit flat-to-read/write plan passes check with only expected seed placeholder warnings and preserves BOUNDARY-006/BOUNDARY-025");

  const customConsumer = path.join(scratch, "custom-consumer");
  fs.mkdirSync(customConsumer);
  consumer = customConsumer;
  run("git", ["init", "--quiet"]);
  const customDesign = createInstalledSeedDesign({
    runtime: "react-vite",
    featureNames: ["archive", "billing", "orders"],
    applications: { client: { kind: "react-client", root: "web/client" } },
    architecture: {
      layers: { domain: "model", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" },
      extensions: { "backend-integration": true },
      decisions: { "http-client": "feature" },
      features: {
        archive: {
          extensions: { "server-cache": true },
          decisions: {
            "server-cache-library": "tanstack-query",
            "cache-invalidation": "events",
          },
        },
        orders: {
          extensions: { "server-cache": true },
          decisions: {
            "server-cache-library": "tanstack-query",
            "cache-invalidation": "events",
            "api-contracts": "dto",
            "use-case-organization": "read-write",
          },
        },
        billing: { extensions: { "backend-integration": false } },
      },
    },
    selection: { starters: true, examples: [
      { id: "tanstack-query-orders", owner: "archive" },
      { id: "tanstack-query-orders", owner: "orders" },
    ] },
  });
  write("design.json", `${JSON.stringify(customDesign, null, 2)}\n`);
  const customSeed = command(["seed", "--design", "design.json"]);
  await assignIsolatedPlaywrightPort(path.join(consumer, customDesign.applications.client.root));
  fs.symlinkSync(installedModules, path.join(consumer, "node_modules"), "junction");
  clean([customSeed.projection]);
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  const customSources = walk(path.join(consumer, "web/client/src/features/orders"));
  assert.ok(customSources.some((filename) => /_orders-queries\.example\.ts$/.test(filename)));
  assert.ok(customSources.some((filename) => /_order-list\.example\.tsx$/.test(filename)));
  const archiveSources = walk(path.join(consumer, "web/client/src/features/archive"));
  assert.ok(archiveSources.some((filename) => /_orders-queries\.example\.ts$/.test(filename)));

  const archiveWrapperPath = "web/client/src/features/archive/wiring/archive-feature.tsx";
  write(archiveWrapperPath, `import { OrdersFeature } from "@/features/archive/wiring/_orders-feature.example.js";

import type { ReactElement } from "react";

export function ArchiveFeature(): ReactElement {
  return <OrdersFeature />;
}
`);
  const archiveIndexPath = "web/client/src/features/archive/index.ts";
  const archiveIndex = fs.readFileSync(path.join(consumer, archiveIndexPath), "utf8");
  assert.match(archiveIndex, /export \{ OrdersFeature \} from/);
  write(archiveIndexPath, `${archiveIndex}\nexport { ArchiveFeature } from "@/features/archive/wiring/archive-feature.js";\n`);
  write("web/client/src/app/query-lifecycle-test.tsx", `import { useQueryClient } from "@tanstack/react-query";
import { StrictMode, useEffect, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";

import { ApplicationProviders } from "@/app/providers/_query-client-provider.example.js";

import { ArchiveFeature } from "@/features/archive/index.js";
import { OrdersFeature } from "@/features/orders/index.js";

declare global {
  interface Window {
    __querySignalCount?: number;
    __queryAbortCount?: number;
    __queryClients?: Record<string, ReturnType<typeof useQueryClient>>;
  }
}

interface QueryInvalidationEvent {
  readonly type: "updated";
  readonly action: { readonly type: "invalidate" };
  readonly query: { readonly queryKey: readonly unknown[] };
}

function isQueryInvalidationEvent(event: unknown): event is QueryInvalidationEvent {
  if (typeof event !== "object" || event === null || !("type" in event) || !("action" in event) || !("query" in event)) return false;
  const action = event.action;
  const query = event.query;
  return event.type === "updated" && typeof action === "object" && action !== null &&
    "type" in action && action.type === "invalidate" && typeof query === "object" && query !== null &&
    "queryKey" in query && Array.isArray(query.queryKey);
}

function queryInvalidationOwner(event: unknown): "orders" | "archive" | null {
  if (!isQueryInvalidationEvent(event)) return null;
  const owner: unknown = event.query.queryKey[1];
  return owner === "orders" || owner === "archive" ? owner : null;
}

const originalFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
  if (typeof input === "string" && input.includes("/demo-api/archive/orders") && init?.method !== "PATCH") {
    window.__querySignalCount = (window.__querySignalCount ?? 0) + Number(Boolean(init?.signal));
    return new Promise<Response>((resolve, reject) => {
      const timer = window.setTimeout(() => { void originalFetch(input, init).then(resolve, reject); }, 1200);
      init?.signal?.addEventListener("abort", () => {
        window.__queryAbortCount = (window.__queryAbortCount ?? 0) + 1;
        window.clearTimeout(timer);
        reject(new DOMException("Query was cancelled.", "AbortError"));
      }, { once: true });
    });
  }
  return originalFetch(input, init);
};

interface QueryStatusProps {
  readonly appId: string;
  readonly showOrders: boolean;
  readonly showArchive: boolean;
}

export function QueryStatus({ appId, showOrders, showArchive }: QueryStatusProps): ReactElement {
  const queryClient = useQueryClient();
  const [invalidations, setInvalidations] = useState({ orders: 0, archive: 0 });
  useEffect(() => {
    // The test retains the committed client handle to inspect cache disposal
    // after unmount. Publishing it must not mutate globals during render.
    window.__queryClients ??= {};
    window.__queryClients[appId] = queryClient;
  }, [appId, queryClient]);
  useEffect(() => queryClient.getQueryCache().subscribe((event) => {
    const owner = queryInvalidationOwner(event);
    if (owner === "orders") setInvalidations((current) => ({ ...current, orders: current.orders + 1 }));
    if (owner === "archive") setInvalidations((current) => ({ ...current, archive: current.archive + 1 }));
  }), [queryClient]);
  return <>
    <output data-testid={appId + "-orders-invalidations"}>{invalidations.orders}</output>
    <output data-testid={appId + "-archive-invalidations"}>{invalidations.archive}</output>
    {showOrders && <OrdersFeature />}
    {showArchive && <ArchiveFeature />}
  </>;
}

export function TestApplication({ appId }: { readonly appId: string }): ReactElement {
  const [mounted, setMounted] = useState(true);
  const [showOrders, setShowOrders] = useState(true);
  const [showArchive, setShowArchive] = useState(appId === "app-a");
  return <section data-testid={appId}>
    <button type="button" onClick={() => setShowOrders(false)}>Unmount orders</button>
    <button type="button" onClick={() => setShowArchive(false)}>Unmount archive</button>
    <button type="button" onClick={() => setMounted(false)}>Unmount application</button>
    {mounted && <ApplicationProviders>
      <QueryStatus appId={appId} showOrders={showOrders} showArchive={showArchive} />
    </ApplicationProviders>}
  </section>;
}

const container = document.getElementById("root");
if (!container) throw new Error("The lifecycle test root is missing.");
createRoot(container).render(<StrictMode><main><TestApplication appId="app-a" /><TestApplication appId="app-b" /></main></StrictMode>);
`);
  write("web/client/query-lifecycle.html", `<!doctype html>
<html lang="en"><head><meta charset="UTF-8" /><title>Query lifecycle acceptance</title></head>
<body><div id="root"></div><script type="module" src="/src/app/query-lifecycle-test.tsx"></script></body></html>
`);
  const testRoot = `${customDesign.paths.tests}/e2e`;
  write(`${testRoot}/query-lifecycle.e2e.test.ts`, `/*
 * @scenario-id acceptance-query-lifecycle
 * @targets application:client
 * @scenario Query invalidation remains active after a feature unmounts.
 * @flow Browser journey → event cache invalidation → mounted feature list.
 * @expect The active list remains scoped and updates after an event.
 */
import { expect, test } from "@playwright/test";

test("keeps event invalidation alive after a feature unmounts and scopes it per client and feature", async ({ page }) => {
  let releaseMutation = () => {};
  let markMutationStarted = () => {};
  const mutationGate = new Promise<void>((resolve) => { releaseMutation = resolve; });
  const mutationStarted = new Promise<void>((resolve) => { markMutationStarted = resolve; });
  await page.route("**/demo-api/orders/orders", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify([
      { id: "orders-1001", item: "Workshop materials", status: "pending" },
      { id: "orders-1002", item: "Travel kit", status: "pending" },
    ]),
  }));
  await page.route("**/demo-api/orders/orders/orders-1001", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    markMutationStarted();
    await mutationGate;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      id: "orders-1001", item: "Workshop materials", status: "ready",
    }) });
  });
  await page.goto("/query-lifecycle.html");
  const appA = page.getByTestId("app-a");
  const appB = page.getByTestId("app-b");
  const ordersA = appA.getByRole("region", { name: "orders orders" });
  const firstOrderA = ordersA.getByRole("listitem").filter({ hasText: "Workshop materials" });
  await expect(ordersA.getByText("Workshop materials")).toBeVisible();
  await expect(appB.getByRole("region", { name: "orders orders" }).getByText("Workshop materials")).toBeVisible();
  await firstOrderA.getByRole("button", { name: "Mark ready" }).click();
  await mutationStarted;
  await appA.getByRole("button", { name: "Unmount orders" }).click();
  releaseMutation();
  await expect(appA.getByTestId("app-a-orders-invalidations")).toHaveText("1");
  await expect(appA.getByTestId("app-a-archive-invalidations")).toHaveText("0");
  await expect(appB.getByTestId("app-b-orders-invalidations")).toHaveText("0");
});

test("forwards AbortSignal through the generated query port and fetch adapter", async ({ page }) => {
  await page.goto("/query-lifecycle.html");
  const appA = page.getByTestId("app-a");
  await expect(appA.getByRole("region", { name: "archive orders" }).getByText("Loading orders...")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__querySignalCount ?? 0)).toBeGreaterThan(0);
  const abortsBeforeUnmount = await page.evaluate(() => window.__queryAbortCount ?? 0);
  await appA.getByRole("button", { name: "Unmount archive" }).click();
  await expect.poll(() => page.evaluate(() => window.__queryAbortCount ?? 0)).toBeGreaterThan(abortsBeforeUnmount);
});

test("disconnects the app composition scope when its provider unmounts during a pending write", async ({ page }) => {
  let releaseMutation = () => {};
  let markMutationStarted = () => {};
  const mutationGate = new Promise<void>((resolve) => { releaseMutation = resolve; });
  const mutationStarted = new Promise<void>((resolve) => { markMutationStarted = resolve; });
  await page.route("**/demo-api/orders/orders", (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify([
      { id: "orders-1001", item: "Workshop materials", status: "pending" },
      { id: "orders-1002", item: "Travel kit", status: "pending" },
    ]),
  }));
  await page.route("**/demo-api/orders/orders/orders-1001", async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    markMutationStarted();
    await mutationGate;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      id: "orders-1001", item: "Workshop materials", status: "ready",
    }) });
  });
  await page.goto("/query-lifecycle.html");
  const appA = page.getByTestId("app-a");
  const ordersA = appA.getByRole("region", { name: "orders orders" });
  const firstOrderA = ordersA.getByRole("listitem").filter({ hasText: "Workshop materials" });
  await expect(ordersA.getByText("Workshop materials")).toBeVisible();
  await firstOrderA.getByRole("button", { name: "Mark ready" }).click();
  await mutationStarted;
  await appA.getByRole("button", { name: "Unmount application" }).click();
  releaseMutation();
  await expect.poll(() => page.evaluate(() => window.__queryClients?.["app-a"]
    ?.getMutationCache().getAll().at(-1)?.state.status ?? null)).toBe("success");
  await expect.poll(() => page.evaluate(() => window.__queryClients?.["app-a"]
    ?.getQueryState(["orders", "orders"])?.isInvalidated ?? false)).toBe(false);
});
`);
  const knipConfig = JSON.parse(fs.readFileSync(path.join(consumer, ".monoatlas/knip.json"), "utf8"));
  const clientKnipConfig = knipConfig.workspaces["web/client"];
  clientKnipConfig.entry = [...new Set([...clientKnipConfig.entry, "src/app/query-lifecycle-test.tsx"])];
  write(".monoatlas/knip.json", `${JSON.stringify(knipConfig, null, 2)}\n`);
  run(npm, ["run", "build"]);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"]);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"]);
  console.log("PASS generated React modules preserve delayed event writes across feature unmounts, isolate clients/features, clean up provider scope, and forward cancellation");

  const billingQuery = "web/client/src/features/billing/model/forbidden-query.ts";
  write(billingQuery, 'import { useQuery } from "@tanstack/react-query";\nvoid useQuery;\n');
  result = check(1);
  assert.ok(result.diagnostics.some(({ ruleId, location }) => ruleId === "BOUNDARY-024" && location?.file === billingQuery),
    "TanStack Query should remain scoped to the feature that selected it with custom paths and layers");
  fs.rmSync(path.join(consumer, billingQuery));
  clean([customSeed.projection], { additionalParticipantFiles: [`${testRoot}/query-lifecycle.e2e.test.ts`] });
  console.log("PASS custom paths/layers build, and a second feature does not inherit the Query decision");

  passed = true;
  console.log("TanStack Query consumer acceptance passed.");
} finally {
  if (process.env.MONOATLAS_ACCEPTANCE_KEEP === "1" || !passed) {
    console.log(`Consumer and evidence retained at ${scratch}`);
  } else fs.rmSync(scratch, { recursive: true, force: true });
}
