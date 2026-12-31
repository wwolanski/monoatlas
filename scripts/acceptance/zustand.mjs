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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-zustand-acceptance-"));
const installer = path.join(scratch, "installer");
const appRoot = path.join(scratch, "generated-app");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const localCli = path.join(repository, "packages/cli/bin/matlas.js");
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

function check(directory, cli, projection, { additionalParticipantFiles = [], additionalDiagnosticKeys = [] } = {}) {
  const execution = spawnSync(process.execPath, [cli, "check", "--format", "json", "--full"], {
    cwd: directory,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (execution.error) throw execution.error;
  assert.ok(execution.status === 0 || execution.status === 1,
    `MonoAtlas check exited ${execution.status}\n${execution.stderr}`);
  const result = JSON.parse(execution.stdout);
  assertSeedProviderOutcome(result, { root: directory, projections: [projection], additionalParticipantFiles, additionalDiagnosticKeys });
}

const stateArchitecture = {
  extensions: { "client-state": true, "ui-state": true },
  decisions: { "state-engine": "zustand", "ui-state-engine": "zustand", "state-binding": "hooks", "state-access": "actions", "ui-state-actions": "directory" },
};
const architecture = {
  extensions: { ...stateArchitecture.extensions, "backend-integration": true, "server-cache": true },
  decisions: { ...stateArchitecture.decisions, "server-cache-library": "tanstack-query" },
};
const selection = { starters: true, examples: [
  { id: "cart-state", owner: "orders" },
  { id: "order-draft", owner: "orders" },
  { id: "tanstack-query-orders", owner: "orders" },
] };
const sources = (project) => Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
  .map((entry) => [entry.path, entry.content]));

try {
  fs.mkdirSync(installer, { recursive: true });
  run("git", ["init", "--quiet"], installer);
  const designOptions = { runtime: "react-vite", featureNames: ["orders"], architecture, selection };
  const { createSeedDesign } = await import("@monoatlas/analyzer/architecture");
  write(installer, "design.json", JSON.stringify(createSeedDesign(designOptions), null, 2));
  run(process.execPath, [localCli, "seed", "--design", "design.json", "--format", "json"], installer);

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], installer);
  const installedModules = path.join(installer, "node_modules");
  const installedCli = path.join(installedModules, "@monoatlas/cli/bin/matlas.js");
  const installerRequire = createRequire(path.join(installer, "package.json"));
  const { createSeedDesign: createInstalledSeedDesign, createSeedProject } = await import(pathToFileURL(
    installerRequire.resolve("@monoatlas/analyzer/architecture")).href);
  const project = createSeedProject(createInstalledSeedDesign(designOptions));
  const files = sources(project);
  const dependencies = JSON.parse(files["client/package.json"]).dependencies;
  assert.ok(dependencies.zustand);
  assert.ok(dependencies["@tanstack/react-query"]);
  materialize(project, appRoot, installedModules);
  await assignIsolatedPlaywrightPort(path.join(appRoot, project.design.applications.client.root));
  // Consumer-authored vanilla namespace imports have the same store-only API.
  // They must not inherit the React hooks exported by Zustand's root entrypoint.
  for (const relative of [
    "client/src/features/orders/application/state/store/_cart-store.example.ts",
    "client/src/features/orders/ui/state/store/_order-draft-store.example.ts",
  ]) {
    assert.match(files[relative], /import \{ createStore \} from "zustand\/vanilla";/);
    write(appRoot, relative, files[relative]
      .replace('import { createStore } from "zustand/vanilla";', 'import * as Vanilla from "zustand/vanilla";')
      .replace("return createStore<", "return Vanilla.createStore<"));
  }
  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"], appRoot);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"], appRoot);
  console.log("PASS installed Zustand application/UI state and Query examples build, check, and retain the greeting behavior");

  write(appRoot, "client/tests/e2e/cart-order-examples.e2e.test.ts", `/*
 * @scenario-id acceptance-zustand-cart-order-examples
 * @targets application:client
 * @scenario Cart and order draft examples expose their declared user actions.
 * @flow Browser interactions → feature state actions → rendered cart and draft views.
 * @expect Selected examples render and update their own state.
 */
import { expect, test } from "@playwright/test";

test("selected cart and order-draft examples expose their scenario actions", async ({ page }) => {
  await page.goto("/");
  const cart = page.getByRole("region", { name: "orders cart" });
  const draft = page.getByRole("region", { name: "orders order draft" });
  await expect(cart.getByRole("heading", { name: "Shopping cart" })).toBeVisible();
  await expect(cart.getByRole("listitem")).toHaveCount(0);
  await cart.getByRole("button", { name: "Add notebook" }).click();
  await cart.getByRole("button", { name: "Add notebook" }).click();
  await expect(cart.getByRole("listitem")).toHaveCount(1);
  await expect(cart.getByRole("listitem")).toHaveText("Notebook × 2");
  await expect(cart.getByRole("status")).toHaveText("1 product, 2 items total.");
  await draft.getByLabel("Delivery instructions").fill("Call when outside");
  const preview = draft.getByRole("complementary", { name: "Order preview" });
  await expect(preview).toContainText("Call when outside");
  await draft.getByRole("button", { name: "Use standard instruction" }).click();
  await expect(draft.getByLabel("Delivery instructions")).toHaveValue("Leave the parcel at reception.");
  await expect(preview).toContainText("Leave the parcel at reception.");
  await draft.getByRole("button", { name: "Clear order draft" }).click();
  await expect(draft.getByLabel("Delivery instructions")).toHaveValue("");
  await expect(preview).toContainText("No delivery instructions provided.");
  await cart.getByRole("button", { name: "Empty cart" }).click();
  await expect(cart.getByRole("listitem")).toHaveCount(0);
});
`);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1", "tests/e2e/cart-order-examples.e2e.test.ts"], appRoot);
  console.log("PASS selected cart and order-draft scenarios run through scenario-specific example source");

  const featureNames = [];
  const features = {};
  for (const selectors of ["colocated", "directory"]) {
    for (const binding of ["hooks", "direct"]) {
      for (const access of ["actions", "direct"]) {
        const owner = `matrix-${featureNames.length.toString().padStart(2, "0")}`;
        featureNames.push(owner);
        features[owner] = { decisions: {
          "state-selectors": selectors, "ui-state-selectors": selectors,
          "state-binding": binding, "ui-state-binding": binding,
          "state-access": access, "ui-state-access": access,
          "state-subscriptions": featureNames.length % 2 ? "atomic" : "selected",
          "ui-state-subscriptions": featureNames.length % 2 ? "selected" : "atomic",
        } };
      }
    }
  }
  assert.equal(featureNames.length, 8);
  featureNames.push("mixed-native", "mixed-custom");
  features["mixed-native"] = { decisions: {
    "ui-state-engine": "react", "state-subscriptions": "atomic", "state-binding": "hooks",
  } };
  features["mixed-custom"] = { decisions: {
    "state-engine": "custom", "ui-state-subscriptions": "atomic", "ui-state-binding": "direct",
  } };
  const applications = { client: { kind: "react-client", root: "web/client" } };
  const layers = { domain: "model", application: "use-cases", infrastructure: "adapters", ui: "ui", composition: "assembly" };
  const matrixProject = createSeedProject(createInstalledSeedDesign({
    runtime: "react-vite", featureNames, applications,
    architecture: { ...stateArchitecture, layers, features },
    selection: { examples: featureNames.flatMap((owner) => [
      ...(owner === "mixed-custom" ? [] : [{ id: "cart-state", owner }]),
      { id: owner === "mixed-native" ? "product-filters" : "order-draft", owner },
    ]) },
  }));
  assert.equal(featureNames.length, 10);
  const matrixRoot = path.join(scratch, "layout-matrix");
  materialize(matrixProject, matrixRoot, installedModules);
  run(npm, ["run", "build"], matrixRoot);
  check(matrixRoot, installedCli, matrixProject.entries, {
    additionalDiagnosticKeys: ["web/client/src/features/mixed-custom/use-cases/state/store:STATE-014"],
  });
  console.log("PASS 8 selector/binding/access combinations and native/custom mixed-engine fixtures build/check with custom paths and layers; only the intentionally unimplemented custom store is reported");

  const noDemoProject = createSeedProject(createInstalledSeedDesign({
    runtime: "react-vite", featureNames: ["orders"], applications,
    architecture: { ...stateArchitecture, layers },
    selection: { starters: true },
  }));
  const noDemoFiles = sources(noDemoProject);
  assert.ok(JSON.parse(noDemoFiles["web/client/package.json"]).dependencies.zustand);
  assert.match(noDemoFiles["web/client/src/features/orders/use-cases/state/store/store.ts"], /createStore/);
  assert.match(noDemoFiles["web/client/src/features/orders/ui/state/store/state.ts"], /createStore/);
  assert.doesNotMatch(noDemoFiles["web/client/src/app/main.ts"], /ZustandStateDemo|ZustandUiStateDemo/);
  const noDemoRoot = path.join(scratch, "no-demo");
  materialize(noDemoProject, noDemoRoot, installedModules);
  run(npm, ["run", "build"], noDemoRoot);
  check(noDemoRoot, installedCli, noDemoProject.entries);
  console.log("PASS both Zustand modules work without optional business examples");

  const preservedSources = new Map(Object.entries(noDemoFiles)
    .filter(([relative]) => relative.startsWith("web/client/")));
  const manifestPath = path.join(noDemoRoot, "web/client/package.json");
  for (const engine of ["custom", "zustand"]) {
    // Simulate a custom-engine repository without the declaration before adding Zustand again.
    if (engine === "zustand") {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      delete manifest.dependencies.zustand;
      write(noDemoRoot, "web/client/package.json", JSON.stringify(manifest, null, 2));
    }
    write(noDemoRoot, "configure-state.request.json", JSON.stringify({
      kind: "configure-state", scope: { kind: "application", applicationId: "client" }, feature: "orders",
      decisions: { "state-engine": engine, "ui-state-engine": engine },
    }, null, 2));
    const command = (args) => JSON.parse(run(process.execPath, [installedCli, ...args, "--format", "json", "--full"], noDemoRoot));
    const configPath = path.join(noDemoRoot, ".monoatlas/config.yaml");
    const configBefore = fs.readFileSync(configPath, "utf8");
    const manifestBefore = fs.readFileSync(manifestPath, "utf8");
    const plan = command(["plan", "configure-state.request.json", "--save", `configure-${engine}.plan.json`]);
    assert.equal(plan.status, "requires-work");
    assert.equal(plan.executable, false);
    assert.ok(plan.tasks.length > 0);
    assert.equal(fs.readFileSync(configPath, "utf8"), configBefore);
    assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestBefore);
    assert.equal(command(["validate-plan", `configure-${engine}.plan.json`]).valid, true);
    const preview = command(["apply", `configure-${engine}.plan.json`, "--dry-run"]);
    assert.equal(preview.status, "dry-run");
    assert.equal(fs.readFileSync(configPath, "utf8"), configBefore);
    assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestBefore);
    const application = command(["apply", `configure-${engine}.plan.json`]);
    assert.equal(application.ok, true);
    assert.equal(application.status, "requires-work");
    assert.equal(application.verification.status, "not-run");
    assert.ok(JSON.parse(fs.readFileSync(manifestPath, "utf8")).dependencies.zustand,
      "engine removal preserves an existing dependency; engine activation declares a missing dependency");
    for (const [relative, content] of preservedSources) {
      assert.equal(fs.readFileSync(path.join(noDemoRoot, relative), "utf8"), content,
        `configure-state must preserve existing implementation ${relative}`);
    }
    const repeated = command(["apply", `configure-${engine}.plan.json`]);
    assert.equal(repeated.alreadyApplied, true);
    assert.equal(repeated.status, "requires-work");
    assert.equal(fs.existsSync(path.join(noDemoRoot, "package-lock.json")), false,
      "applying an architecture plan must not install dependencies");
  }
  console.log("PASS installed configure-state round trip preserves source/manual tasks and retains or declares Zustand without installing");

  write(appRoot, "client/src/features/orders/composition/state-acceptance-probe.tsx", `import { useState } from "react";

import { useCartActions, useCartItems } from "@/features/orders/ui/hooks/application-state/_use-cart.example.js";
import { useOrderDraftActions, useOrderDraftText } from "@/features/orders/ui/hooks/ui-state/_use-order-draft.example.js";

import type { ReactElement } from "react";

export function StateAcceptanceProbe(): ReactElement {
  const applicationActions = useCartActions();
  const uiActions = useOrderDraftActions();
  const cartItems = useCartItems();
  const draftText = useOrderDraftText();
  const [initialActions] = useState({ applicationActions, uiActions });
  const [count, setCount] = useState(0);
  return <section aria-label="State runtime probe">
    <output data-testid="actions-stable">{String(initialActions.applicationActions === applicationActions && initialActions.uiActions === uiActions)}</output>
    <output data-testid="cart-items">{cartItems.map((item) => item.sku + ":" + item.quantity).join(",") || "empty"}</output>
    <output data-testid="draft">{draftText}</output>
    <output data-testid="local-count">{count}</output>
    <button type="button" onClick={() => setCount((value) => value + 1)}>Rerender probe</button>
  </section>;
}

export function ApplicationMissingProviderProbe(): ReactElement {
  useCartItems();
  return <p>Application provider is required.</p>;
}

export function UiMissingProviderProbe(): ReactElement {
  useOrderDraftText();
  return <p>UI provider is required.</p>;
}
`);
  write(appRoot, "client/src/features/orders/index.ts", `${files["client/src/features/orders/index.ts"]}
export { ApplicationMissingProviderProbe, StateAcceptanceProbe, UiMissingProviderProbe } from "@/features/orders/composition/state-acceptance-probe.js";
`);
  write(appRoot, "client/src/app/main.ts", `import { Component, createElement, Fragment, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { ApplicationProviders } from "@/app/providers/_query-client-provider.example.js";

import { ApplicationMissingProviderProbe, FeatureCartStateScope, FeatureOrderDraftScope, GreetingFeature, OrdersFeature, StateAcceptanceProbe, UiMissingProviderProbe } from "@/features/orders/index.js";
import "@/shared/ui/styles/globals.css";

import type { ReactElement, ReactNode } from "react";

interface BoundaryProps { readonly children?: ReactNode; readonly id: string; }
interface BoundaryState { readonly error: string | null; }
class MissingProviderBoundary extends Component<BoundaryProps, BoundaryState> {
  state: BoundaryState = { error: null };
  static getDerivedStateFromError(error: unknown): BoundaryState {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  render(): ReactNode {
    return this.state.error
      ? createElement("output", { "data-testid": this.props.id }, this.state.error)
      : this.props.children;
  }
}
function FeatureInstance({ id, scopeKey }: { readonly id: string; readonly scopeKey: string }): ReactElement {
  return createElement("div", { "data-testid": id },
    createElement(FeatureCartStateScope, { key: "scope-" + scopeKey },
      createElement(FeatureOrderDraftScope, null,
        createElement(Fragment, null, createElement(GreetingFeature), createElement(OrdersFeature), createElement(StateAcceptanceProbe)))));
}
function App(): ReactElement {
  const [firstMount, setFirstMount] = useState(0);
  return createElement(StrictMode, null,
    createElement(ApplicationProviders, null,
      createElement("main", null,
        createElement("h1", null, "Your MonoAtlas project"),
        createElement("button", { type: "button", "data-testid": "remount-first", onClick: () => setFirstMount((value) => value + 1) }, "Remount first feature"),
        createElement(FeatureInstance, { id: "instance-a", scopeKey: String(firstMount) }),
        createElement(FeatureInstance, { id: "instance-b", scopeKey: "second" }),
        createElement(MissingProviderBoundary, { id: "application-provider-error" }, createElement(ApplicationMissingProviderProbe)),
        createElement(MissingProviderBoundary, { id: "ui-provider-error" }, createElement(UiMissingProviderProbe)))));
}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(App));
`);
  write(appRoot, "client/tests/e2e/zustand-runtime.e2e.test.ts", `/*
 * @scenario-id acceptance-zustand-runtime
 * @targets application:client
 * @scenario Mounted Zustand instances preserve independent feature state.
 * @flow Browser interactions → selected state bindings → rendered feature views.
 * @expect Independent instances retain their own state through updates and remounts.
 */
import { expect, test } from "@playwright/test";

test("Zustand stores isolate mounted instances, reset/remount independently, and preserve drafts across Query updates", async ({ page }) => {
  const runtimeErrors: string[] = [];
  page.on("pageerror", (error) => runtimeErrors.push(error.message));
  await page.goto("/");
  const first = page.getByTestId("instance-a");
  const second = page.getByTestId("instance-b");
  const firstCart = first.getByRole("region", { name: "orders cart" });
  const secondCart = second.getByRole("region", { name: "orders cart" });
  const firstDraft = first.getByRole("region", { name: "orders order draft" });
  const secondDraft = second.getByRole("region", { name: "orders order draft" });
  const firstOrders = first.getByRole("region", { name: "orders orders" });
  const secondOrders = second.getByRole("region", { name: "orders orders" });

  await expect(firstOrders.getByText("Workshop materials")).toBeVisible();
  await expect(secondOrders.getByText("Workshop materials")).toBeVisible();
  await firstCart.getByRole("button", { name: "Add notebook" }).click();
  await firstCart.getByRole("button", { name: "Add notebook" }).click();
  await firstDraft.getByLabel("Delivery instructions").fill("draft-one");
  await expect(first.getByTestId("cart-items")).toHaveText("notebook:2");
  await expect(firstCart.getByRole("listitem")).toHaveCount(1);
  await expect(firstCart.getByRole("listitem")).toHaveText("Notebook × 2");
  await expect(firstCart.getByRole("status")).toHaveText("1 product, 2 items total.");
  await expect(first.getByTestId("draft")).toHaveText("draft-one");
  const firstPreview = firstDraft.getByRole("complementary", { name: "Order preview" });
  await expect(firstPreview).toContainText("draft-one");
  await expect(second.getByTestId("cart-items")).toHaveText("empty");
  await expect(secondDraft.getByLabel("Delivery instructions")).toHaveValue("");
  await secondCart.getByRole("button", { name: "Add notebook" }).click();
  await secondDraft.getByLabel("Delivery instructions").fill("draft-two");

  await firstOrders.getByRole("button", { name: "Mark ready" }).first().click();
  await expect(firstOrders.getByText("Order status saved.")).toBeVisible();
  await expect(firstOrders.getByText("Ready").first()).toBeVisible();
  await expect(secondOrders.getByText("Ready").first()).toBeVisible();
  await expect(firstDraft.getByLabel("Delivery instructions")).toHaveValue("draft-one");
  await expect(secondDraft.getByLabel("Delivery instructions")).toHaveValue("draft-two");

  await expect(first.getByTestId("actions-stable")).toHaveText("true");
  await first.getByRole("button", { name: "Rerender probe" }).click();
  await expect(first.getByTestId("local-count")).toHaveText("1");
  await expect(first.getByTestId("actions-stable")).toHaveText("true");
  await firstCart.getByRole("button", { name: "Empty cart" }).click();
  await expect(first.getByTestId("cart-items")).toHaveText("empty");
  await expect(firstDraft.getByLabel("Delivery instructions")).toHaveValue("draft-one");
  await expect(second.getByTestId("cart-items")).toHaveText("notebook:1");
  await firstCart.getByRole("button", { name: "Add notebook" }).click();
  await firstDraft.getByRole("button", { name: "Clear order draft" }).click();
  await expect(firstDraft.getByLabel("Delivery instructions")).toHaveValue("");
  await expect(firstPreview).toContainText("No delivery instructions provided.");
  await expect(first.getByTestId("cart-items")).toHaveText("notebook:1");
  await expect(secondDraft.getByLabel("Delivery instructions")).toHaveValue("draft-two");
  await expect(first.getByTestId("actions-stable")).toHaveText("true");

  await firstDraft.getByLabel("Delivery instructions").fill("before-remount");
  await page.getByTestId("remount-first").click();
  await expect(first.getByTestId("cart-items")).toHaveText("empty");
  await expect(firstDraft.getByLabel("Delivery instructions")).toHaveValue("");
  await expect(first.getByTestId("local-count")).toHaveText("0");
  await expect(second.getByTestId("cart-items")).toHaveText("notebook:1");
  await expect(secondDraft.getByLabel("Delivery instructions")).toHaveValue("draft-two");
  await expect(firstOrders.getByText("Ready").first()).toBeVisible();
  await expect(page.getByTestId("application-provider-error")).toContainText("CartStateProvider");
  await expect(page.getByTestId("ui-provider-error")).toContainText("OrderDraftStateProvider");
  expect(runtimeErrors.filter((message) => !message.includes("Provider"))).toEqual([]);
});
`);
  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries, {
    additionalParticipantFiles: [
      "client/tests/e2e/cart-order-examples.e2e.test.ts",
      "client/tests/e2e/zustand-runtime.e2e.test.ts",
    ],
  });
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1", "tests/e2e/zustand-runtime.e2e.test.ts"], appRoot);
  console.log("PASS browser instance isolation, independent reset/remount, stable actions, provider errors, and Query cache/draft separation");
  passed = true;
} finally {
  if (passed && process.env.MONOATLAS_KEEP_ACCEPTANCE !== "1") fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Acceptance workspace retained at ${scratch}`);
}
