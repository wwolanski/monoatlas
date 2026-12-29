import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assignIsolatedPlaywrightPort } from "./fixtures/playwright-port.mjs";
import { packageArchive } from "./package-archive.mjs";
import { writeSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-readiness-pilot-"));
const tooling = path.join(scratch, "tooling");
const consumer = path.join(scratch, "consumer");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const cleanOnSuccess = process.env.MONOATLAS_PILOT_KEEP !== "1";
let installedCli;
let passed = false;

function run(executable, args, cwd, expectedStatus = 0, timeout = 300_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 24 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus,
    `${executable} ${args.join(" ")} exited ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  return { stdout: result.stdout, stderr: result.stderr };
}

function runClientBrowserTests() {
  return run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=4"], consumer, 0, 600_000);
}

function write(root, relativePath, contents) {
  const filename = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

function addWorkspacePattern(manifest, pattern) {
  if (Array.isArray(manifest.workspaces)) {
    manifest.workspaces = [...new Set([...manifest.workspaces, pattern])];
    return;
  }
  const workspaces = manifest.workspaces && typeof manifest.workspaces === "object" ? manifest.workspaces : {};
  workspaces.packages = [...new Set([...(Array.isArray(workspaces.packages) ? workspaces.packages : []), pattern])];
  manifest.workspaces = workspaces;
}

function walkFiles(root, relative = "") {
  const absolute = path.join(root, relative);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const child = path.posix.join(relative, entry.name);
    return entry.isDirectory() ? walkFiles(root, child) : entry.isFile() ? [child] : [];
  });
}

function snapshot(root, paths) {
  return new Map(paths.map((relativePath) =>
    [relativePath, fs.readFileSync(path.join(root, relativePath))]));
}

function sha256(contents) {
  return crypto.createHash("sha256").update(contents).digest("hex");
}

function assertSnapshot(root, captured, label) {
  for (const [relativePath, bytes] of captured) {
    assert.deepEqual(fs.readFileSync(path.join(root, relativePath)), bytes,
      `${label} must preserve ${relativePath}`);
  }
}

function command(args, expectedStatus = 0, format = "json") {
  const outputArgs = format === "json" ? ["--format", "json", "--full"] : ["--format", format];
  const { stdout } = run(process.execPath, [installedCli, ...args, ...outputArgs], consumer, expectedStatus);
  return format === "json" ? JSON.parse(stdout) : stdout;
}

function analyze(args = ["check"], expectedStatus = 0) {
  const result = command(args, expectedStatus);
  assert.deepEqual(result.errors, [], `MonoAtlas command errors: ${JSON.stringify(result.errors)}`);
  return result;
}

function assertClean(result, phase) {
  assert.deepEqual(result.diagnostics, [], `${phase} diagnostics:\n${JSON.stringify(result.diagnostics, null, 2)}`);
}

function removeOptionalCommentOnlyStarters(design, featureNames = Object.keys(design.architecture.features)) {
  const sourceRoot = design.paths.source;
  const clientRoot = design.applications.client.root;
  // This pilot completes the generated consumer, so discard only these optional stubs after proving they contain comments alone.
  const placeholders = [
    `${clientRoot}/src/app/providers/dependencies.ts`,
    `${clientRoot}/src/app/routes/routes.ts`,
    `${sourceRoot}/shared/domain/domain.ts`,
    ...featureNames.flatMap((feature) => [
      `${sourceRoot}/features/${feature}/application/use-cases/use-cases.ts`,
      `${sourceRoot}/features/${feature}/composition/create-feature.ts`,
      `${sourceRoot}/features/${feature}/domain/model.ts`,
      `${sourceRoot}/features/${feature}/infrastructure/storage/storage.ts`,
      `${sourceRoot}/features/${feature}/ui/components/view-model.ts`,
    ]),
    ...(featureNames.includes("orders") ? [`${sourceRoot}/features/orders/infrastructure/api/gateway.ts`] : []),
    ...(featureNames.includes("filters") ? [`${sourceRoot}/features/filters/ui/state/store/state.ts`] : []),
  ];
  const removed = [];
  for (const relativePath of placeholders) {
    const filename = path.join(consumer, relativePath);
    if (!fs.existsSync(filename)) continue;
    const contents = fs.readFileSync(filename, "utf8");
    const implementation = contents.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").trim();
    assert.equal(implementation, "", `${relativePath} is an optional comment-only starter before removal`);
    fs.unlinkSync(filename);
    removed.push(relativePath);
  }
  return removed;
}

const report = {
  apiVersion: "monoatlas.readiness-pilot/v1",
  generatedAt: new Date().toISOString(),
  phases: {},
  findings: [],
  limitations: [
    "Static boundary results cover the installed analyzer's recognized source edges; a clean check does not prove runtime, CSS cascade, lifecycle or architectural semantics.",
    "Time, randomness and environment access in domain code remain a semantic review obligation; this pilot records an example but does not claim an automatic checker for it.",
    "Browser evidence covers the concrete generated routes, greeting flow and one CSS custom property in this consumer; it is not exhaustive CSS or application verification.",
  ],
};

try {
  fs.mkdirSync(tooling, { recursive: true });
  fs.mkdirSync(consumer, { recursive: true });
  write(tooling, "package.json", JSON.stringify({ name: "monoatlas-pilot-tooling", private: true, type: "module" }));

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  const tarballDigests = tarballs.map((filename) => ({
    file: path.basename(filename),
    sha256: sha256(fs.readFileSync(filename)),
  }));
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], tooling);
  const toolingRequire = createRequire(path.join(tooling, "package.json"));
  installedCli = path.join(tooling, "node_modules/@monoatlas/cli/bin/matlas.js");
  const architectureEntry = toolingRequire.resolve("@monoatlas/analyzer/architecture");
  const { authorRepositoryConfiguration, createSeedDesign } = await import(pathToFileURL(architectureEntry).href);
  assert.ok(fs.existsSync(installedCli), "the pilot must seed through its separately installed CLI");

  run("git", ["init", "--quiet"], consumer);
  const designOptions = {
    runtime: "react-vite",
    featureNames: ["welcome", "inventory", "orders", "filters"],
    architecture: {
      extensions: { "global-styles": true },
      decisions: { "global-style-organization": "single-file" },
      features: {
        orders: {
          extensions: { "backend-integration": true, "server-cache": true },
          decisions: { "server-cache-library": "tanstack-query" },
        },
        filters: { extensions: { "ui-state": true } },
        inventory: {},
        welcome: {},
      },
    },
    selection: { examples: [
      { id: "inventory-reservation", owner: "inventory" },
      { id: "tanstack-query-orders", owner: "orders" },
      { id: "product-filters", owner: "filters" },
    ] },
  };
  const design = createSeedDesign(designOptions);
  write(consumer, "pilot-design.json", `${JSON.stringify(design, null, 2)}\n`);
  const seeded = JSON.parse(run(process.execPath,
    [installedCli, "seed", "--design", "pilot-design.json", "--format", "json", "--full"], consumer).stdout);
  const removedOptionalPlaceholders = removeOptionalCommentOnlyStarters(design);
  await assignIsolatedPlaywrightPort(path.join(consumer, design.applications.client.root));
  assert.equal(seeded.dryRun, false);
  assert.equal(fs.existsSync(path.join(consumer, "node_modules")), false,
    "seeding must not install consumer dependencies implicitly");
  report.phases.seed = {
    installedAnalyzerEntry: path.relative(tooling, architectureEntry),
    installedCli: path.relative(tooling, installedCli),
    featureNames: Object.keys(design.architecture.features),
    selectedExamples: design.selection.examples,
    projectionEntries: seeded.projection?.entries?.length ?? seeded.projection?.files?.length ?? null,
    removedOptionalCommentOnlyStarters: removedOptionalPlaceholders,
  };

  const sourceRoot = "client/src";
  write(consumer, `${sourceRoot}/shared/http/client.ts`,
    `export async function fetchJson<T>(path: string, options: RequestInit = {}): Promise<T> {\n  const headers = new Headers(options.headers);\n  if (options.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");\n  const response = await fetch(path, { ...options, headers });\n  if (!response.ok) throw new Error("Request failed with status " + response.status + ".");\n  return response.json() as Promise<T>;\n}\n`);
  const oldFetchJsonImport = 'import { fetchJson } from "@/shared/http/_fetch-json.example.js";';
  for (const relativePath of [
    `${sourceRoot}/features/orders/infrastructure/api/_list-orders-api.example.ts`,
    `${sourceRoot}/features/orders/infrastructure/api/_change-order-status-api.example.ts`,
  ]) {
    const source = fs.readFileSync(path.join(consumer, relativePath), "utf8");
    assert.equal(source.split(oldFetchJsonImport).length - 1, 1, `${relativePath} consumes the selected shared transport helper`);
    write(consumer, relativePath, source.replace(oldFetchJsonImport,
      'import { fetchJson } from "@/shared/http/client.js";'));
  }
  const exampleTransport = `${sourceRoot}/shared/http/_fetch-json.example.ts`;
  assert.ok(fs.existsSync(path.join(consumer, exampleTransport)), "the selected helper is replaced by the required shared client");
  fs.unlinkSync(path.join(consumer, exampleTransport));
  const staleTransportImports = walkFiles(consumer, sourceRoot).filter((relativePath) =>
    fs.readFileSync(path.join(consumer, relativePath), "utf8").includes("_fetch-json.example"));
  assert.deepEqual(staleTransportImports, [], "all API examples use the required shared HTTP client");
  report.phases.seed.sharedHttpClientPath = `${sourceRoot}/shared/http/client.ts`;
  const globalStyles = `${sourceRoot}/shared/ui/styles/globals.css`;
  const packageRoot = "packages/shared-catalog";
  for (const layer of ["application", "infrastructure", "ui", "composition"]) {
    fs.mkdirSync(path.join(consumer, packageRoot, "src", layer), { recursive: true });
  }
  const packageFiles = {
    "package.json": JSON.stringify({
      name: "@pilot/shared-catalog", version: "1.0.0", type: "module",
      exports: { ".": "./src/public/index.js" },
    }, null, 2),
    "src/public/index.js": 'export { formatSku } from "../domain/sku.js";\n',
    "src/domain/sku.js": 'export function formatSku(value) { return value.trim().toUpperCase(); }\n',
  };
  for (const [relative, contents] of Object.entries(packageFiles)) write(consumer, `${packageRoot}/${relative}`, `${contents}\n`);

  const rootManifestPath = path.join(consumer, "package.json");
  const rootManifest = JSON.parse(fs.readFileSync(rootManifestPath, "utf8"));
  addWorkspacePattern(rootManifest, "packages/*");
  write(consumer, "package.json", `${JSON.stringify(rootManifest, null, 2)}\n`);
  const clientRoot = design.applications.client.root;
  const clientManifestPath = `${clientRoot}/package.json`;
  const clientManifest = JSON.parse(fs.readFileSync(path.join(consumer, clientManifestPath), "utf8"));
  clientManifest.dependencies = { ...clientManifest.dependencies, "@pilot/shared-catalog": "1.0.0" };
  write(consumer, clientManifestPath, `${JSON.stringify(clientManifest, null, 2)}\n`);

  const configPath = ".monoatlas/config.yaml";
  const loadedConfiguration = readRepositoryConfig(consumer);
  const config = loadedConfiguration.parsed;
  config.tooling.paths.packages = "packages";
  const packageId = path.posix.basename(packageRoot);
  config.workspaces[packageId] = { root: packageRoot, manifest: `${packageRoot}/package.json` };
  config.packages[packageId] = {
    workspaceId: packageId,
    name: "@pilot/shared-catalog",
    capabilities: ["browser", "node"],
    policy: {
        enabled: true,
        sourceLint: true,
        layout: "layered",
        layers: {
          domain: "src/domain",
          application: "src/application",
          infrastructure: "src/infrastructure",
          ui: "src/ui",
          composition: "src/composition",
        },
        sourceEntrypoints: [],
        allowedDependencies: null,
        enforcePublicImports: true,
    },
  };
  config.testingSystem.owners.push({
    owner: `package:${packageId}`,
    sourceRoots: ["src"],
    testRoot: "tests",
    management: "unmanaged",
    reason: "Readiness pilot dependency for workspace graph and type declarations; this package fixture does not define package-owned tests.",
  });
  writeSeedConfiguration(consumer, loadedConfiguration, authorRepositoryConfiguration(config));

  const mainPath = `${sourceRoot}/app/main.ts`;
  let main = fs.readFileSync(path.join(consumer, mainPath), "utf8");
  main += `\nvoid import("@pilot/shared-catalog").then(({ formatSku }) => {\n  document.body.dataset.sharedCatalogLabel = formatSku(" inventory-42 ");\n});\n`;
  write(consumer, mainPath, main);
  write(consumer, `${sourceRoot}/shared/lib/pilot-catalog.d.ts`,
    'declare module "@pilot/shared-catalog" { export function formatSku(value: string): string; }\n');
  let stylesheet = fs.readFileSync(path.join(consumer, globalStyles), "utf8");
  stylesheet += "\n:root { --pilot-accent: rgb(23, 85, 120); }\n";
  write(consumer, globalStyles, stylesheet);

  const inventoryReservationTest = `${design.paths.tests}/src/features/inventory/application/use-cases/readiness-inventory-reservation.unit.test.ts`;
  const inventoryApplicationPath = `${sourceRoot}/features/inventory/application/use-cases/reserve-inventory.ts`;
  write(consumer, inventoryApplicationPath,
    `export async function reserveInventory(port: { read(sku: string): Promise<number>; write(sku: string, available: number): Promise<void> }, reserve: (available: number, requested: number) => number, sku: string, requested: number): Promise<number> {\n  const available = await port.read(sku);\n  const remaining = reserve(available, requested);\n  await port.write(sku, remaining);\n  return remaining;\n}\n`);
  const inventoryFeatureEntry = `${sourceRoot}/features/inventory/index.ts`;
  write(consumer, inventoryReservationTest,
    `import { expect, test } from "vitest";\nimport { reserveInventory } from "@/features/inventory/application/use-cases/reserve-inventory.js";\nimport { reserveStock } from "@/features/inventory/domain/examples/_reserve-stock.example.js";\n\ntest("reserves stock through the application port and preserves it on failure", async () => {\n  let available = 8;\n  const port = {\n    read() { return Promise.resolve(available); },\n    write(_sku: string, next: number) { available = next; return Promise.resolve(); },\n  };\n  await expect(reserveInventory(port, reserveStock, "SKU-1", 3)).resolves.toBe(5);\n  expect(available).toBe(5);\n  await expect(reserveInventory(port, reserveStock, "SKU-1", 6)).rejects.toThrow("requested stock exceeds availability");\n  expect(available).toBe(5);\n});\n`);
  const filtersStateTest = `${design.paths.tests}/src/features/filters/ui/readiness-filter-state.unit.test.tsx`;
  write(consumer, filtersStateTest,
    `import { fireEvent, render, screen } from "@testing-library/react";\nimport { expect, test } from "vitest";\nimport { FeatureProductFiltersScope } from "@/features/filters/index.js";\nimport { useProductFilters } from "@/features/filters/ui/hooks/ui-state/_use-product-filters.example.js";\n\nfunction FilterProbe() {\n  const filters = useProductFilters();\n  return <><output data-testid="search">{filters.searchPhrase}</output><button onClick={() => filters.actions.editSearchPhrase("tea")}>Search tea</button></>;\n}\n\ntest("updates filter state through the generated UI binding", () => {\n  render(<FeatureProductFiltersScope><FilterProbe /></FeatureProductFiltersScope>);\n  expect(screen.getByTestId("search")).toHaveTextContent("");\n  fireEvent.click(screen.getByRole("button", { name: "Search tea" }));\n  expect(screen.getByTestId("search")).toHaveTextContent("tea");\n});\n`);
  const pilotBrowserTest = `${design.paths.tests}/e2e/readiness-pilot.e2e.test.ts`;
  write(consumer, pilotBrowserTest,
    `/*\n * @scenario-id readiness-pilot-browser-flow\n * @targets application:client\n * @scenario The welcome journey reads the shared package and global style.\n * @flow Browser greeting submission → rendered response and shared workspace assets.\n * @expect Greeting, package label, and global style are visible.\n */\nimport { expect, test } from "@playwright/test";\n\ntest("preserves the welcome flow and reads the shared package and global style", async ({ page }) => {\n  await page.goto("/");\n  await expect(page.getByRole("region", { name: "welcome greeting" }).getByRole("textbox", { name: "Name" })).toBeVisible();\n  await page.getByRole("region", { name: "welcome greeting" }).getByRole("textbox", { name: "Name" }).fill("Ada");\n  await page.getByRole("region", { name: "welcome greeting" }).getByRole("button", { name: "Greet" }).click();\n  await expect(page.getByRole("region", { name: "welcome greeting" }).getByRole("status")).toHaveText("Hello, Ada!");\n  await expect(page.locator("body")).toHaveAttribute("data-shared-catalog-label", "INVENTORY-42");\n  await expect.poll(() => page.locator("body").evaluate((element) =>\n    getComputedStyle(element).getPropertyValue("--pilot-accent").trim()))\n    .toBe("rgb(23, 85, 120)");\n});\n`);

  const semanticReviewPath = `${sourceRoot}/features/inventory/domain/runtime-context.ts`;
  write(consumer, semanticReviewPath,
    `export function runtimeContext(): { instant: number; nonce: number; mode: string } {\n  return { instant: Date.now(), nonce: Math.random(), mode: import.meta.env.MODE };\n}\n`);
  const inventoryIndexPath = path.join(consumer, inventoryFeatureEntry);
  const inventoryIndex = fs.readFileSync(inventoryIndexPath, "utf8");
  const reserveStockExport = 'export { reserveStock } from "@/features/inventory/domain/examples/_reserve-stock.example.js";';
  assert.equal(fs.readFileSync(path.join(consumer, mainPath), "utf8").includes("reserveStock"), false,
    "reserveStock has no production consumer in the completed pilot");
  assert.equal(inventoryIndex.split(reserveStockExport).length - 1, 1,
    "remove only the unused generated reserveStock public export");
  write(consumer, inventoryFeatureEntry,
    `${inventoryIndex.replace(`${reserveStockExport}\n`, "")}\nexport { runtimeContext } from "@/features/inventory/domain/runtime-context.js";\n`);

  const workspaceInstall = run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], consumer, 0, 600_000);
  installedCli = path.join(consumer, "node_modules/@monoatlas/cli/bin/matlas.js");
  assert.ok(fs.existsSync(installedCli), "the consumer must execute the installed MonoAtlas CLI tarball");
  const consumerRequire = createRequire(path.join(consumer, "package.json"));
  const configApi = await import(pathToFileURL(consumerRequire.resolve("@monoatlas/analyzer/config")).href);
  const { readRepositoryConfig } = configApi;
  report.phases.install = {
    nodeModulesIsConsumerOwned: fs.realpathSync(path.join(consumer, "node_modules")) !== fs.realpathSync(path.join(repository, "node_modules")),
    workspacePackageLinked: fs.realpathSync(path.join(consumer, "node_modules/@pilot/shared-catalog")) === fs.realpathSync(path.join(consumer, packageRoot)),
    installOutputTail: workspaceInstall.stdout.trim().split("\n").slice(-3),
  };
  assert.equal(report.phases.install.nodeModulesIsConsumerOwned, true,
    "MonoAtlas and consumer dependencies must be installed into the separate pilot consumer, not linked from the workspace");

  const baselineBuild = run(npm, ["run", "build"], consumer, 0, 600_000);
  const baselineCheck = analyze(["check"], 0);
  assertClean(baselineCheck, "baseline check");
  const ordersQueryJourney = `${design.paths.tests}/e2e/_orders-orders.example.e2e.test.ts`;
  assert.ok(fs.existsSync(path.join(consumer, ordersQueryJourney)),
    "the selected Query example should contribute an API/cache behavior journey");
  const baselineVitest = run(npm, ["test"], consumer, 0, 600_000);
  const baselinePlaywright = runClientBrowserTests();
  report.phases.baseline = {
    buildOutputTail: baselineBuild.stdout.trim().split("\n").slice(-3),
    diagnosticCount: baselineCheck.diagnostics.length,
    vitestOutputTail: baselineVitest.stdout.trim().split("\n").slice(-5),
    playwrightOutputTail: baselinePlaywright.stdout.trim().split("\n").slice(-5),
    generatedTests: walkFiles(consumer, "client/tests").filter((file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file)),
    inventoryReservationTest,
    inventoryApplicationPath,
    ordersQueryJourney,
    filtersStateTest,
    browserTest: pilotBrowserTest,
    sharedPackagePublicEntry: "@pilot/shared-catalog",
    browserEvidence: ["native greeting flow", "shared package output", "--pilot-accent computed value"],
  };
  report.findings.push({
    case: "false positives in the bounded clean baseline",
    disposition: "none observed in this generated consumer; coverage is limited to the recorded check and tests",
    evidence: {
      diagnosticCount: baselineCheck.diagnostics.length,
      checkedFeatures: Object.keys(design.architecture.features),
      checkedLocalPackage: packageRoot,
      tests: [inventoryReservationTest, filtersStateTest, pilotBrowserTest],
    },
  });

  const addFeatureRequest = "pilot-add-feature.request.json";
  const addFeaturePlanPath = "pilot-add-feature.plan.json";
  write(consumer, addFeatureRequest, `${JSON.stringify({ kind: "add-feature", feature: "reports",
    scope: { kind: "application", applicationId: "client" } }, null, 2)}\n`);
  const addPlan = command(["plan", addFeatureRequest, "--save", addFeaturePlanPath]);
  assert.ok(["reviewable", "requires-work"].includes(addPlan.status));
  assert.equal(command(["validate-plan", addFeaturePlanPath]).valid, true);
  assert.equal(command(["apply", addFeaturePlanPath, "--dry-run"]).ok, true);
  const addApply = command(["apply", addFeaturePlanPath]);
  assert.equal(addApply.ok, true);
  assert.ok(fs.existsSync(path.join(consumer, "client/src/features/reports")));
  const removedReportsPlaceholders = removeOptionalCommentOnlyStarters(design, ["reports"]);
  const reportsEntry = `${sourceRoot}/features/reports/index.ts`;
  const reportsView = `${sourceRoot}/features/reports/ui/components/reports.tsx`;
  const reportsScaffold = fs.readFileSync(path.join(consumer, reportsEntry), "utf8");
  assert.equal(reportsScaffold.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").trim(), "",
    "manual feature implementation replaces only the generated comment-only facade");
  write(consumer, reportsView,
    'import type { ReactElement } from "react";\n\nexport function ReportsFeature(): ReactElement {\n  return <section aria-label="reports"><h2>Reports</h2></section>;\n}\n');
  write(consumer, reportsEntry, 'export { ReportsFeature } from "@/features/reports/ui/components/reports.js";\n');
  const reportsHeading = 'createElement("h1", null, "Your MonoAtlas project"),';
  const mainBeforeReports = fs.readFileSync(path.join(consumer, mainPath), "utf8");
  assert.equal(mainBeforeReports.split(reportsHeading).length - 1, 1, "the application has one root heading before adding the reports view");
  const welcomeImport = /^(import [^\n]+ from "@\/features\/welcome\/index\.js";)$/m;
  assert.ok(welcomeImport.test(mainBeforeReports), "the completed feature import joins the existing feature import group");
  write(consumer, mainPath, mainBeforeReports
    .replace(welcomeImport, 'import { ReportsFeature } from "@/features/reports/index.js";\n$1')
    .replace(reportsHeading, `${reportsHeading}\n    createElement(ReportsFeature, { key: "reports" }),`));
  const completedBrowserScenario = fs.readFileSync(path.join(consumer, pilotBrowserTest), "utf8")
    .replace("The welcome journey reads the shared package and global style.", "The welcome and reports journeys expose feature views and shared workspace assets.")
    .replace("Browser greeting submission → rendered response and shared workspace assets.", "Browser navigation and greeting submission → feature views, rendered response and shared workspace assets.")
    .replace("Greeting, package label, and global style are visible.", "Feature views, greeting, package label, and global style are visible.");
  write(consumer, pilotBrowserTest, completedBrowserScenario + '\ntest("renders the completed reports feature", async ({ page }) => {\n  await page.goto("/");\n  await expect(page.getByRole("region", { name: "reports" }).getByRole("heading", { name: "Reports", exact: true })).toBeVisible();\n});\n');
  report.phases.dailyAddition = {
    status: addPlan.status,
    validated: true,
    dryRun: true,
    applied: true,
    newFeatureDirectory: "client/src/features/reports",
    manualImplementationFiles: [reportsEntry, reportsView, mainPath],
    removedOptionalCommentOnlyStarters: removedReportsPlaceholders,
  };

  const forbiddenPath = "client/src/features/inventory/domain/forbidden-react.ts";
  write(consumer, forbiddenPath,
    'import { useState } from "react";\nexport const invalidDomainDependency = useState;\n');
  const violationCheck = analyze(["check"], 1);
  const boundaryDiagnostic = violationCheck.diagnostics.find(({ ruleId, location }) =>
    ruleId === "BOUNDARY-011" && location?.file === forbiddenPath);
  assert.ok(boundaryDiagnostic, `expected BOUNDARY-011 at ${forbiddenPath}; got ${JSON.stringify(violationCheck.diagnostics)}`);
  assert.match(boundaryDiagnostic.message, /framework-independent|application-facing/i,
    "the finding must include concrete repair guidance");
  fs.rmSync(path.join(consumer, forbiddenPath));
  const repairedCheck = analyze(["check"]);
  assertClean(repairedCheck, "check after repairing BOUNDARY-011");
  const semanticInspection = command(["inspect", semanticReviewPath]);
  const inspectionPayload = semanticInspection.inspection ?? semanticInspection;
  assert.equal(inspectionPayload.apiVersion, "monoatlas.repository-path-inspection/v1");
  const domainPolicy = inspectionPayload.context?.policies?.find(({ id }) => id === "domain-responsibility-review");
  assert.ok(domainPolicy, "path inspection must expose the exact domain responsibility policy");
  assert.ok(domainPolicy.checks.some(({ kind }) => kind === "review"),
    "domain responsibility must be represented as a review obligation");
  assert.ok(inspectionPayload.context?.reviews?.some(({ id }) => id.startsWith("domain-responsibility-review")),
    "path inspection must expose the domain review entry");
  const reviewCoverage = inspectionPayload.coverage;
  assert.equal(reviewCoverage?.analysis?.status, "not-run");
  const applicableRules = reviewCoverage.rules.filter(({ status }) => status !== "out-of-scope");
  assert.ok(applicableRules.length > 0, "inspection must report applicable control coverage");
  assert.ok(applicableRules.every(({ status }) => status === "not-run"),
    "inspection must report applicable controls as not-run");
  assert.ok(reviewCoverage.rules.every(({ executors }) => executors.every(({ status }) => status === "not-run")),
    "inspection must leave all executors unrun");
  const semanticCheck = repairedCheck.diagnostics.filter(({ location }) => location?.file === semanticReviewPath);
  assert.deepEqual(semanticCheck, [], "the explicit time/random/environment example is review-only in this pilot");
  report.findings.push({
    case: "recognized domain-to-framework boundary",
    disposition: "fixed-and-rechecked",
    evidence: { ruleId: boundaryDiagnostic.ruleId, file: boundaryDiagnostic.location.file, message: boundaryDiagnostic.message },
  }, {
    case: "time, randomness and environment access in domain code",
    disposition: "semantic-review-only; no automatic detector claimed",
    evidence: {
      file: semanticReviewPath,
      checkDiagnostics: semanticCheck.length,
      policyId: domainPolicy.id,
      policyStatus: "review",
      reviewEntries: inspectionPayload.context.reviews,
      coverageAnalysisStatus: reviewCoverage.analysis.status,
      controlCoverageStatus: "not-run",
      controlCoverageRuleCount: applicableRules.length,
      outOfScopeRuleCount: reviewCoverage.rules.length - applicableRules.length,
    },
  });

  const stylePlanPath = "pilot-configure-styles.plan.json";
  const styleRequestPath = "pilot-configure-styles.request.json";
  const styleConfigBefore = fs.readFileSync(path.join(consumer, configPath));
  const existingSources = walkFiles(consumer, sourceRoot);
  const sourceBeforeTransition = snapshot(consumer, existingSources);
  write(consumer, styleRequestPath, `${JSON.stringify({
    kind: "configure-architecture",
    scope: { kind: "application", applicationId: "client" },
    extensions: { "global-styles": true },
    decisions: { "global-style-organization": "split" },
  }, null, 2)}\n`);
  const stylePlan = command(["plan", styleRequestPath, "--save", stylePlanPath]);
  assert.equal(stylePlan.status, "requires-work");
  assert.ok(stylePlan.tasks.length > 0);
  assert.equal(fs.readFileSync(path.join(consumer, configPath)).compare(styleConfigBefore), 0,
    "planning the style transition must not alter configuration bytes");
  assertSnapshot(consumer, sourceBeforeTransition, "style planning");
  assert.equal(command(["validate-plan", stylePlanPath]).valid, true);
  const styleDryRun = command(["apply", stylePlanPath, "--dry-run"]);
  assert.equal(styleDryRun.ok, true);
  assert.equal(styleDryRun.verification.status, "not-run");
  assertSnapshot(consumer, sourceBeforeTransition, "style dry-run");
  const styleApplied = command(["apply", stylePlanPath]);
  assert.equal(styleApplied.ok, true);
  assert.equal(styleApplied.status, "requires-work");
  assert.equal(styleApplied.verification.status, "not-run");
  assertSnapshot(consumer, sourceBeforeTransition, "style apply before manual work");
  const configAfterStyle = readRepositoryConfig(consumer).parsed;
  assert.equal(configAfterStyle.applications.client.architecture.decisions["global-style-organization"], "split");

  write(consumer, `${sourceRoot}/shared/ui/styles/tokens.css`, ":root { --pilot-accent: rgb(23, 85, 120); }\n");
  let splitStyles = fs.readFileSync(path.join(consumer, globalStyles), "utf8");
  splitStyles = splitStyles.replace("\n:root { --pilot-accent: rgb(23, 85, 120); }\n", "\n");
  splitStyles = `@import "./tokens.css";\n${splitStyles}`;
  write(consumer, globalStyles, splitStyles);
  const transitionCheck = analyze(["check"], 0);
  assertClean(transitionCheck, "check after completing split stylesheet tasks");
  const transitionBuild = run(npm, ["run", "build"], consumer, 0, 600_000);
  const finalVitest = run(npm, ["test"], consumer, 0, 600_000);
  const finalPlaywright = runClientBrowserTests();
  report.phases.styles = {
    planStatus: stylePlan.status,
    tasks: stylePlan.tasks,
    dryRunVerification: styleDryRun.verification.status,
    applyVerification: styleApplied.verification.status,
    preservedSourceCountBeforeManualWork: sourceBeforeTransition.size,
    manuallyMovedTokenTo: `${sourceRoot}/shared/ui/styles/tokens.css`,
    finalCheckDiagnostics: transitionCheck.diagnostics.length,
    vitestOutputTail: finalVitest.stdout.trim().split("\n").slice(-5),
    playwrightOutputTail: finalPlaywright.stdout.trim().split("\n").slice(-5),
    buildOutputTail: transitionBuild.stdout.trim().split("\n").slice(-3),
    computedStyleAndGreeting: "checked by consumer Playwright test",
  };

  const { runPilotAdoption } = await import("./pilot-adoption.mjs");
  const adoption = await runPilotAdoption({ scratch, tarballs });
  report.phases.adoption = adoption;
  report.findings.push({
    case: "existing-repository adoption without source migration",
    disposition: "recorded by isolated installed-consumer adoption fixture",
    evidence: adoption,
  }, {
    case: "nested package and unmanaged backend without declared architecture roles",
    disposition: "unclassified; no role inferred, so the consumer must choose any layered ownership explicitly",
    evidence: adoption.phases.discovery,
  }, {
    case: "static entrypoint findings in the adoption fixture",
    disposition: "recorded for consumer review; warnings remain visible and no rule is disabled",
    evidence: adoption.warningDispositions,
  });

  const { measurePilotAnalysis } = await import("./pilot-measurement.mjs");
  const measurement = await measurePilotAnalysis({ root: consumer, cli: installedCli, samples: 3 });
  report.measurement = measurement;
  const installedAnalyzerManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@monoatlas/analyzer/package.json"), "utf8"));
  const installedCliManifest = JSON.parse(fs.readFileSync(path.join(consumer, "node_modules/@monoatlas/cli/package.json"), "utf8"));
  report.reproducibility = {
    tarballs: tarballDigests,
    installedVersions: { analyzer: installedAnalyzerManifest.version, cli: installedCliManifest.version },
    consumerDesignSha256: sha256(fs.readFileSync(path.join(consumer, "pilot-design.json"))),
    consumerConfigSha256: sha256(fs.readFileSync(path.join(consumer, configPath))),
    npmVersion: run(npm, ["--version"], consumer).stdout.trim(),
  };
  report.measurementLimits = [
    "Three separate installed-CLI check processes on this host and this generated consumer; timing and maxRSS are observations, not an SLA or threshold.",
    "OS, filesystem cache, node version, dependency graph and background load can affect the sample values.",
  ];

  report.phases.final = {
    checkDiagnostics: transitionCheck.diagnostics.length,
    build: "passed",
    vitest: "passed",
    playwright: "passed",
    installedConsumer: true,
    ruleControlsChanged: false,
  };
  const outputPath = process.env.MONOATLAS_PILOT_REPORT;
  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(path.resolve(outputPath), `${JSON.stringify(report, null, 2)}\n`);
  }
  passed = true;
  console.log(`readiness pilot passed${outputPath ? `; report: ${path.resolve(outputPath)}` : ""}`);
} finally {
  if (passed && cleanOnSuccess) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`readiness pilot workspace retained at ${scratch}`);
}
