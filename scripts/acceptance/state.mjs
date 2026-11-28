import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assignIsolatedPlaywrightPort } from "./fixtures/playwright-port.mjs";
import { assertSeedProviderOutcome } from "./fixtures/seed-provider-outcome.mjs";


const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-state-acceptance-"));
const installer = path.join(scratch, "installer");
const appRoot = path.join(scratch, "generated-app");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const localCli = path.join(repository, "packages/cli/bin/repoatlas.js");
const packagePaths = ["analyzer", "cli"].map((name) => path.join(repository, "packages", name));
let passed = false;

function run(executable, args, cwd, status = 0, timeout = 240_000) {
  const result = spawnSync(executable, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status,
    `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function materialize(project, directory, installedModules) {
  fs.mkdirSync(directory, { recursive: true });
  for (const entry of project.entries) {
    const filename = path.join(directory, entry.path);
    if (entry.kind === "directory") fs.mkdirSync(filename, { recursive: true });
    else if (entry.kind === "file") write(directory, entry.path, entry.content);
  }
  fs.symlinkSync(installedModules, path.join(directory, "node_modules"), "junction");
  run("git", ["init", "--quiet"], directory);
}

function check(directory, cli, projection, { additionalParticipantFiles = [] } = {}) {
  const execution = spawnSync(process.execPath, [cli, "check", "--format", "json", "--full"], {
    cwd: directory,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (execution.error) throw execution.error;
  assert.ok(execution.status === 0 || execution.status === 1,
    `RepoAtlas check exited ${execution.status}\n${execution.stderr}`);
  const result = JSON.parse(execution.stdout);
  assertSeedProviderOutcome(result, { root: directory, projections: [projection], additionalParticipantFiles });
}

const architecture = {
  extensions: { "backend-integration": true, "server-cache": true, "ui-state": true },
  decisions: { "server-cache-library": "tanstack-query", "ui-state-actions": "directory" },
};
const selection = { examples: [
  { id: "product-filters", owner: "orders" },
  { id: "tanstack-query-orders", owner: "orders" },
] };

try {
  fs.mkdirSync(installer, { recursive: true });
  run("git", ["init", "--quiet"], installer);
  const designPath = path.join(installer, "design.json");
  const designOptions = { runtime: "react-vite", featureNames: ["orders"], architecture, selection };
  const { createSeedDesign } = await import(pathToFileURL(
    path.join(repository, "packages/analyzer/src/public/architecture.js")).href);
  fs.writeFileSync(designPath, `${JSON.stringify(createSeedDesign(designOptions), null, 2)}\n`);
  run(process.execPath, [localCli, "seed", "--design", "design.json", "--format", "json"], installer);

  const tarballs = packagePaths.map((directory) => {
    const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", scratch], directory));
    return path.join(scratch, packed[0].filename);
  });
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.REPOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], installer);

  const installedModules = path.join(installer, "node_modules");
  const installedCli = path.join(installedModules, "@repoatlas/cli/bin/repoatlas.js");
  const installerRequire = createRequire(path.join(installer, "package.json"));
  const { createSeedDesign: createInstalledSeedDesign, createSeedProject } = await import(pathToFileURL(
    installerRequire.resolve("@repoatlas/analyzer/architecture")).href);
  const { loadConfig } = await import(pathToFileURL(
    installerRequire.resolve("@repoatlas/analyzer/config")).href);
  const project = createSeedProject(createInstalledSeedDesign(designOptions));
  const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
  const main = files["client/src/app/main.ts"];
  assert.match(main, /FeatureStateScope0_/);
  assert.match(main, /OrdersFeature/);
  assert.match(main, /GreetingFeature/);
  assert.match(main, /Runtime0_0/,
    "the selected Query integration binding must remain connected to the feature entrypoint");
  materialize(project, appRoot, installedModules);
  await assignIsolatedPlaywrightPort(path.join(appRoot, project.design.applications.client.root));

  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries);
  run(npm, ["test", "--workspace", "@repoatlas/client", "--", "--maxWorkers=1"], appRoot);
  run(npm, ["run", "test:e2e", "--workspace", "@repoatlas/client", "--", "--workers=1"], appRoot);
  console.log("PASS the selected UI-state and Query examples build, check, and preserve the generated greeting behavior");

  for (const selector of ["colocated", "directory"]) {
    const layoutProject = createSeedProject(createInstalledSeedDesign({
      runtime: "react-vite",
      featureNames: ["orders"],
      applications: { client: { kind: "react-client", root: "web/client" } },
      architecture: {
        extensions: { "ui-state": true },
        layers: {
          domain: "model",
          application: "use-cases",
          infrastructure: "adapters",
          ui: "ui",
          composition: "assembly",
        },
        decisions: { "ui-state-selectors": selector },
      },
      selection: { examples: [{ id: "product-filters", owner: "orders" }] },
    }));
    const layoutRoot = path.join(scratch, "layout-" + selector);
    materialize(layoutProject, layoutRoot, installedModules);
    run(npm, ["run", "build"], layoutRoot);
    check(layoutRoot, installedCli, layoutProject.entries);
    console.log("PASS " + selector + " UI-state selectors build and check with renamed paths and layers");
  }

  const noDemoProject = createSeedProject(createInstalledSeedDesign({
    runtime: "react-vite",
    featureNames: ["orders"],
      applications: { client: { kind: "react-client", root: "web/client" } },
    architecture: {
      extensions: { "ui-state": true },
      layers: {
        domain: "model",
        application: "use-cases",
        infrastructure: "adapters",
        ui: "ui",
        composition: "assembly",
      },
    },
  }));
  const noDemoRoot = path.join(scratch, "no-demo");
  materialize(noDemoProject, noDemoRoot, installedModules);
  const noDemoFiles = Object.fromEntries(noDemoProject.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
  const noDemoGreeting = noDemoFiles["web/client/src/features/orders/ui/components/greeting-form.tsx"];
  assert.match(noDemoGreeting, /useUiState\(\)/,
    "the ordinary greeting form should consume native state even when the optional state demo is absent");
  assert.match(noDemoGreeting, /actions\.editDraft/,
    "the ordinary greeting form should use the shared draft action");
  run(npm, ["run", "build"], noDemoRoot);
  check(noDemoRoot, installedCli, noDemoProject.entries);
  console.log("PASS native UI state without a business demo builds, checks, passes Knip, and uses the greeting draft consumer");

  const noDemoConfigPath = path.join(noDemoRoot, ".repoatlas/config.yaml");
  const configBefore = fs.readFileSync(noDemoConfigPath, "utf8");
  const selectorDirectory = "web/client/src/features/orders/ui/state/selectors";
  const preservedPaths = [
    "web/client/src/features/orders/ui/state/store/state.ts",
    "web/client/src/features/orders/ui/components/greeting-form.tsx",
  ];
  const preservedSources = new Map(preservedPaths.map((relative) =>
    [relative, fs.readFileSync(path.join(noDemoRoot, relative), "utf8")]));
  assert.match(preservedSources.get(preservedPaths[0]), /selectSelectedItemId/,
    "the no-demo seed should start with colocated selectors");
  assert.equal(fs.existsSync(path.join(noDemoRoot, selectorDirectory)), false);

  write(noDemoRoot, "configure-state.request.json", `${JSON.stringify({
    kind: "configure-state",
    scope: { kind: "application", applicationId: "client" },
    feature: "orders",
    decisions: { "ui-state-selectors": "directory" },
  }, null, 2)}\n`);
  const statePlan = JSON.parse(run(process.execPath, [installedCli, "plan", "configure-state.request.json",
    "--save", "configure-state.plan.json", "--format", "json", "--full"], noDemoRoot));
  assert.equal(statePlan.status, "requires-work");
  assert.equal(statePlan.executable, false);
  assert.ok(statePlan.tasks.length > 0, "selector layout migration should retain semantic work");
  const selectorNodePath = statePlan.stateChange.after.find((node) =>
    node.nodeId === "feature.ui-state-selectors.directory.state-selectors")?.path;
  assert.equal(selectorNodePath, selectorDirectory);
  assert.ok(statePlan.operations.some((operation) =>
    operation.kind === "update-config" && operation.path === ".repoatlas/config.yaml"));
  assert.equal(statePlan.operations.some((operation) =>
    operation.kind === "create-directory" && operation.path === selectorDirectory), false,
  "the optional selector boundary should remain absent until source files are added");
  assert.equal(fs.readFileSync(noDemoConfigPath, "utf8"), configBefore,
    "planning must leave configuration bytes untouched");
  for (const [relative, contents] of preservedSources) {
    assert.equal(fs.readFileSync(path.join(noDemoRoot, relative), "utf8"), contents,
      `planning must preserve ${relative}`);
  }

  const validation = JSON.parse(run(process.execPath, [installedCli, "validate-plan", "configure-state.plan.json",
    "--format", "json", "--full"], noDemoRoot));
  assert.equal(validation.valid, true);
  const preview = JSON.parse(run(process.execPath, [installedCli, "apply", "configure-state.plan.json",
    "--dry-run", "--format", "json", "--full"], noDemoRoot));
  assert.equal(preview.ok, true);
  assert.equal(preview.status, "dry-run");
  assert.equal(preview.verification.status, "not-run");
  assert.equal(fs.readFileSync(noDemoConfigPath, "utf8"), configBefore,
    "dry-run must not write configuration");
  assert.equal(fs.existsSync(path.join(noDemoRoot, selectorDirectory)), false,
    "dry-run must not create the selected selector directory");

  const application = JSON.parse(run(process.execPath, [installedCli, "apply", "configure-state.plan.json",
    "--format", "json", "--full"], noDemoRoot));
  assert.equal(application.ok, true);
  assert.equal(application.status, "requires-work");
  assert.equal(application.verification.status, "not-run");
  assert.deepEqual(application.verification.tasks, statePlan.tasks);
  assert.equal(loadConfig(noDemoRoot)
    .applications.client.architecture.features.orders.decisions["ui-state-selectors"], "directory");
  assert.equal(fs.existsSync(path.join(noDemoRoot, selectorDirectory)), false,
    "applying the configuration should not create an empty optional selector directory");
  for (const [relative, contents] of preservedSources) {
    assert.equal(fs.readFileSync(path.join(noDemoRoot, relative), "utf8"), contents,
      `apply must preserve ${relative} for manual wiring`);
  }

  const repeatedApplication = JSON.parse(run(process.execPath, [installedCli, "apply", "configure-state.plan.json",
    "--format", "json", "--full"], noDemoRoot));
  assert.equal(repeatedApplication.ok, true);
  assert.equal(repeatedApplication.status, "requires-work");
  assert.equal(repeatedApplication.alreadyApplied, true);
  assert.equal(repeatedApplication.verification.status, "not-run");
  assert.deepEqual(repeatedApplication.verification.tasks, statePlan.tasks);
  const repeatedPlan = JSON.parse(run(process.execPath, [installedCli, "plan", "configure-state.request.json",
    "--format", "json", "--full"], noDemoRoot));
  assert.equal(repeatedPlan.status, "manual");
  assert.deepEqual(repeatedPlan.operations, []);
  const taskLocations = (task) => [...new Map((task.locations ?? []).map(({ path: locationPath, kind, role, module, responsibility }) => {
    const location = { path: locationPath, kind, role, module, responsibility };
    return [JSON.stringify(location), location];
  })).values()].sort((left, right) => left.path.localeCompare(right.path) || left.kind.localeCompare(right.kind));
  assert.deepEqual(repeatedPlan.tasks.map(({ code, path: taskPath, automatic, message, locations }) => ({
    code, path: taskPath, automatic, message,
    locations: taskLocations({ locations }),
    afterLocations: locations.filter((location) => location.phase === "after"),
  })), statePlan.tasks.map(({ code, path: taskPath, automatic, message, locations }) => ({
    code, path: taskPath, automatic, message,
    locations: taskLocations({ locations }),
    afterLocations: locations.filter((location) => location.phase === "after"),
  })), "replanning must retain task meaning, resolved paths, roles, and after-state locations");
  const observedFiles = new Set(repeatedPlan.preconditions.filter((entry) => entry.kind === "file").map((entry) => entry.path));
  for (const plannedTask of statePlan.tasks) {
    const repeatedTask = repeatedPlan.tasks.find((task) => task.code === plannedTask.code);
    assert.ok(repeatedTask, `replanning must retain ${plannedTask.code}`);
    for (const file of plannedTask.files ?? []) assert.ok(repeatedTask.files.includes(file),
      `replanning must retain the observed review candidate ${file}`);
    for (const file of repeatedTask.files ?? []) {
      if (!(plannedTask.files ?? []).includes(file)) assert.ok(observedFiles.has(file),
        `new review candidate ${file} must be an observed file, not an inferred filename`);
    }
  }
  console.log("PASS installed CLI plans, validates, dry-runs, and applies configure-state while preserving source and manual tasks");

  write(appRoot, "client/src/features/orders/composition/state-acceptance-probe.tsx", `import { useState, type ReactElement } from "react";

import { useProductFilters } from "@/features/orders/ui/hooks/ui-state/_use-product-filters.example.js";

export function StateAcceptanceProbe(): ReactElement {
  const { state, actions } = useProductFilters();
  const [localCount, setLocalCount] = useState(0);
  const [initialActions] = useState(actions);
  const actionsStable = initialActions === actions;
  return <section aria-label="State runtime probe">
    <output data-testid="actions-stable">{String(actionsStable)}</output>
    <output data-testid="probe-local-count">{localCount}</output>
    <output data-testid="probe-selection">{state.categoryId ?? "none"}</output>
    <button type="button" data-testid="probe-rerender" onClick={() => setLocalCount((value) => value + 1)}>Rerender probe</button>
  </section>;
}
`);
  write(appRoot, "client/src/features/orders/composition/state-missing-provider-probe.tsx", `import { useProductFilters } from "@/features/orders/ui/hooks/ui-state/_use-product-filters.example.js";

import type { ReactElement } from "react";

export function StateMissingProviderProbe(): ReactElement {
  useProductFilters();
  return <p>This component needs its feature UI-state provider.</p>;
}
`);

  write(appRoot, "client/src/features/orders/composition/_product-filters.example.tsx", `import { StateAcceptanceProbe } from "@/features/orders/composition/state-acceptance-probe.js";
import { ProductList } from "@/features/orders/ui/components/_product-list.example.js";
import { ProductSearch } from "@/features/orders/ui/components/_product-search.example.js";

import type { ReactElement } from "react";

export function ProductFilters(): ReactElement {
  return <>
    <ProductList />
    <ProductSearch />
    <StateAcceptanceProbe />
  </>;
}
`);
  write(appRoot, "client/src/features/orders/index.ts", `${files["client/src/features/orders/index.ts"]}
export { StateMissingProviderProbe } from "@/features/orders/composition/state-missing-provider-probe.js";
`);
  write(appRoot, "client/src/app/main.ts", `import { Component, createElement, Fragment, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { ApplicationProviders } from "@/app/providers/_query-client-provider.example.js";

import { FeatureProductFiltersScope, GreetingFeature, OrdersFeature, StateMissingProviderProbe } from "@/features/orders/index.js";
import "@/shared/ui/styles/globals.css";

import type { ReactElement, ReactNode } from "react";

interface ErrorBoundaryProps { readonly children: ReactNode; }
interface ErrorBoundaryState { readonly error: string | null; }

class MissingProviderBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };
  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  render(): ReactNode {
    return this.state.error
      ? createElement("output", { "data-testid": "missing-provider-error" }, this.state.error)
      : this.props.children;
  }
}

function FeatureInstance({ id, scopeKey }: { readonly id: string; readonly scopeKey: string }): ReactElement {
  return createElement("div", { "data-testid": id },
    createElement(FeatureProductFiltersScope, { key: scopeKey },
      createElement(Fragment, null, createElement(GreetingFeature), createElement(OrdersFeature))));
}

function App(): ReactElement {
  const [firstMount, setFirstMount] = useState(0);
  return createElement(StrictMode, null,
    createElement(ApplicationProviders, null,
      createElement("main", null,
        createElement("h1", null, "Your RepoAtlas project"),
        createElement("button", { type: "button", "data-testid": "remount-first", onClick: () => setFirstMount((value) => value + 1) }, "Remount first feature"),
        createElement(FeatureInstance, { id: "instance-a", scopeKey: \`orders-first-\${firstMount}\` }),
        createElement(FeatureInstance, { id: "instance-b", scopeKey: "orders-second" }),
        createElement(MissingProviderBoundary, null, createElement(StateMissingProviderProbe)))));
}

const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(App));
`);
  write(appRoot, "client/tests/e2e/state-runtime.e2e.test.ts", `/*
 * @scenario-id acceptance-state-runtime
 * @targets application:client
 * @scenario Mounted feature instances isolate shared state while composing with Query.
 * @flow Browser state changes → feature providers → independent rendered instances.
 * @expect State remains isolated between instances and resets on remount.
 */
import { expect, test } from "@playwright/test";

test("native shared UI state is scoped to each mounted feature and composes with Query", async ({ page }) => {
  await page.goto("/");
  const first = page.getByTestId("instance-a");
  const second = page.getByTestId("instance-b");
  const firstSelection = first.getByRole("region", { name: "orders product filters" });
  const secondSelection = second.getByRole("region", { name: "orders product filters" });
  const firstDraft = first.getByRole("region", { name: "orders product search" });
  const secondDraft = second.getByRole("region", { name: "orders product search" });
  const firstOrders = first.getByRole("region", { name: "orders orders" });
  const secondOrders = second.getByRole("region", { name: "orders orders" });

  await expect(firstOrders.getByText("Workshop materials")).toBeVisible();
  await expect(secondOrders.getByText("Workshop materials")).toBeVisible();
  await expect(firstSelection.getByText("Desk lamp", { exact: true })).toBeVisible();
  await expect(firstSelection.getByText("Floor lamp")).toBeVisible();
  await expect(firstSelection.getByText("Office chair")).toBeVisible();
  await firstOrders.getByRole("button", { name: "Mark ready" }).first().click();
  await expect(firstOrders.getByText("Order status saved.")).toBeVisible();
  await expect(firstOrders.getByText("Ready").first()).toBeVisible();

  await firstSelection.getByRole("button", { name: "Lighting" }).click();
  await expect(firstSelection.getByRole("status")).toHaveText("Showing: lighting");
  await expect(firstSelection.getByText("Desk lamp", { exact: true })).toBeVisible();
  await expect(firstSelection.getByText("Floor lamp")).toBeVisible();
  await expect(firstSelection.getByText("Office chair")).toHaveCount(0);
  await expect(secondSelection.getByRole("status")).toHaveText("All categories");
  await firstDraft.getByLabel("Search phrase").fill("desk lamp");
  await expect(firstSelection.getByText("Search: desk lamp")).toBeVisible();
  await expect(firstSelection.getByText("Desk lamp", { exact: true })).toBeVisible();
  await expect(firstSelection.getByText("Floor lamp")).toHaveCount(0);
  await expect(firstSelection.getByText("Office chair")).toHaveCount(0);
  await expect(secondSelection.getByText("Search: Any product")).toBeVisible();
  await secondSelection.getByRole("button", { name: "Seating" }).click();
  await secondDraft.getByLabel("Search phrase").fill("reading chair");
  await expect(secondSelection.getByText("No products match these filters.", { exact: true })).toBeVisible();

  const greeting = first.getByRole("region", { name: "orders greeting" });
  await greeting.getByRole("textbox", { name: "Name" }).fill("Ada");
  await greeting.getByRole("button", { name: "Greet" }).click();
  await expect(greeting.getByRole("status")).toHaveText("Hello, Ada!");

  const probe = first.getByRole("region", { name: "State runtime probe" });
  await expect(probe.getByTestId("actions-stable")).toHaveText("true");
  await probe.getByTestId("probe-rerender").click();
  await expect(probe.getByTestId("probe-local-count")).toHaveText("1");
  await expect(probe.getByTestId("actions-stable")).toHaveText("true");

  await firstSelection.getByRole("button", { name: "Clear filters" }).click();
  await expect(firstSelection.getByRole("status")).toHaveText("All categories");
  await expect(firstDraft.getByLabel("Search phrase")).toHaveValue("");
  await expect(secondSelection.getByText("Showing: seating", { exact: true })).toBeVisible();
  await expect(secondDraft.getByLabel("Search phrase")).toHaveValue("reading chair");

  await firstSelection.getByRole("button", { name: "Lighting" }).click();
  await firstDraft.getByLabel("Search phrase").fill("before-remount");
  await page.getByTestId("remount-first").click();
  const remountedFirst = page.getByTestId("instance-a");
  await expect(remountedFirst.getByRole("region", { name: "orders product filters" }).getByRole("status"))
    .toHaveText("All categories");
  await expect(remountedFirst.getByRole("region", { name: "orders product search" }).getByLabel("Search phrase"))
    .toHaveValue("");
  await expect(secondSelection.getByText("Showing: seating", { exact: true })).toBeVisible();
  await expect(secondDraft.getByLabel("Search phrase")).toHaveValue("reading chair");

  await expect(page.getByTestId("missing-provider-error"))
    .toContainText("useProductFilters must be rendered inside ProductFiltersProvider for this feature instance.");
});
`);

  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries, {
    additionalParticipantFiles: ["client/tests/e2e/state-runtime.e2e.test.ts"],
  });
  run(npm, ["run", "test:e2e", "--workspace", "@repoatlas/client", "--", "--workers=1", "tests/e2e/state-runtime.e2e.test.ts"], appRoot);
  console.log("PASS mounted-instance isolation, shared selection/draft, stable actions, reset/remount, local useState, missing-provider error, and Query interaction");
  passed = true;
} finally {
  if (passed && process.env.REPOATLAS_KEEP_ACCEPTANCE !== "1") fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Acceptance workspace retained at ${scratch}`);
}
