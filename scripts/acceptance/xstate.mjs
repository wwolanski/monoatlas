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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-xstate-acceptance-"));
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
  // npm may place the exact version from the seed below the client workspace.
  const clientModules = path.join(installer, "client/node_modules");
  if (fs.existsSync(clientModules)) fs.symlinkSync(clientModules, path.join(directory, "client/node_modules"), "junction");
  run("git", ["init", "--quiet"], directory);
}

function check(directory, cli, projection, unusedDependencies = [], { additionalParticipantFiles = [], expectedRuleIds = [] } = {}) {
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
  const unused = result.diagnostics.filter(({ ruleId }) => ["DEPS-001", "DEPS-002"].includes(ruleId))
    .map(({ ruleId, severity, location, provider, evidence }) =>
      [location?.file, ruleId, severity, provider?.id, provider?.rule, evidence?.issueType, evidence?.item?.name]);
  const expected = unusedDependencies.map(({ file, name, development }) => [file,
    development ? "DEPS-002" : "DEPS-001", "warning", "knip",
    development ? "devDependencies" : "dependencies", development ? "devDependencies" : "dependencies", name]);
  assert.deepEqual(unused.sort(), expected.sort(), "only explicitly expected unconsumed starter dependencies may be reported");
  const expectedRules = [...expectedRuleIds].sort();
  const expectedDiagnostics = result.diagnostics.filter(({ ruleId }) => expectedRules.includes(ruleId));
  const actualRules = expectedDiagnostics.map(({ ruleId }) => ruleId).sort();
  assert.deepEqual(actualRules, expectedRules, "active integrations without selected implementation sources must report their exact missing rule IDs");
  assertSeedProviderOutcome(result, { root: directory, projections: [projection], additionalParticipantFiles,
    additionalDiagnosticKeys: [
      ...expected.map(([file, rule]) => `${file}:${rule}`),
      ...expectedDiagnostics.map(({ ruleId, location }) => `${location?.file ?? "<repository>"}:${ruleId}`),
    ] });
  return result;
}

function noStarterDependencies(project, { examples = false } = {}) {
  assert.equal(project.design.selection.starters, false);
  const file = `${project.design.applications.client.root}/package.json`;
  const manifest = JSON.parse(project.entries.find((entry) => entry.path === file).content);
  const integrations = new Set(["@tanstack/query-core", "@tanstack/react-query", "@xstate/react", "xstate", "zustand"]);
  return [
    ...(!examples ? Object.keys(manifest.dependencies).filter((name) => integrations.has(name))
      .map((name) => ({ file, name, development: false })) : []),
    ...(manifest.devDependencies?.["@testing-library/user-event"]
      ? [{ file, name: "@testing-library/user-event", development: true }] : []),
  ];
}

const workflowArchitecture = {
  extensions: { "workflow-state": true },
  decisions: { "workflow-engine": "xstate" },
};
const architecture = {
  extensions: { ...workflowArchitecture.extensions, "ui-state": true, "backend-integration": true, "server-cache": true },
  decisions: { ...workflowArchitecture.decisions, "ui-state-engine": "zustand", "server-cache-library": "tanstack-query" },
};
const selection = { starters: true, examples: [
  { id: "order-fulfillment", owner: "orders" },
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

  // Resolve the React binding peer against the exact runtime chosen by the generated client.
  const runtime = JSON.parse(fs.readFileSync(path.join(installer, "client/package.json"), "utf8")).dependencies.xstate;
  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs, `xstate@${runtime}`], installer);
  const installedModules = path.join(installer, "node_modules");
  const installedCli = path.join(installedModules, "@monoatlas/cli/bin/matlas.js");
  const installerRequire = createRequire(path.join(installer, "package.json"));
  const { createSeedDesign: createInstalledSeedDesign, createSeedDesignFromPreset, createSeedProject, getSeedPresets } = await import(pathToFileURL(
    installerRequire.resolve("@monoatlas/analyzer/architecture")).href);
  const project = createSeedProject(createInstalledSeedDesign(designOptions));
  const files = sources(project);
  const dependencies = JSON.parse(files["client/package.json"]).dependencies;
  for (const name of ["xstate", "@xstate/react", "zustand", "@tanstack/react-query"]) assert.ok(dependencies[name]);
  assert.match(files["client/src/features/orders/ui/components/_order-fulfillment.example.tsx"], /Fulfill order 1042/);
  assert.match(files["client/src/features/orders/infrastructure/workflow-effects/_submit-order.example.ts"], /Inventory confirmation timed out/);
  materialize(project, appRoot, installedModules);
  await assignIsolatedPlaywrightPort(path.join(appRoot, project.design.applications.client.root));
  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries);
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"], appRoot);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"], appRoot);
  console.log("PASS installed XState, Zustand and Query examples build, check, and preserve the greeting behavior");

  const applications = { client: { kind: "react-client", root: "web/client" } };
  const layers = { domain: "model", application: "use-cases", infrastructure: "adapters", ui: "ui", composition: "assembly" };
  const noDemoProject = createSeedProject(createInstalledSeedDesign({
    runtime: "react-vite", featureNames: ["orders"], applications, selection: { starters: true },
    architecture: { ...workflowArchitecture, layers },
  }));
  const noDemoFiles = sources(noDemoProject);
  const standaloneDependencies = JSON.parse(noDemoFiles["web/client/package.json"]).dependencies;
  assert.ok(standaloneDependencies.xstate);
  assert.ok(standaloneDependencies["@xstate/react"]);
  for (const name of ["zustand", "@tanstack/react-query", "@tanstack/query-core"]) {
    assert.equal(standaloneDependencies[name], undefined, `XState alone must not activate ${name}`);
  }
  for (const [relative, content] of Object.entries(noDemoFiles).filter(([relative]) => relative.startsWith("web/client/"))) {
    assert.doesNotMatch(content, /["'](?:zustand|@tanstack\/)/,
      `Standalone source ${relative} must not depend on an inactive integration`);
  }
  assert.doesNotMatch(noDemoFiles["web/client/src/app/main.ts"], /WorkflowDemo|OrdersFeature|Zustand/);
  assert.ok(Object.values(noDemoFiles).some((content) => content.includes("fromPromise")));
  const noDemoWorkflowPanel = "web/client/src/features/orders/ui/components/workflow-panel.tsx";
  assert.match(noDemoFiles[noDemoWorkflowPanel], /Start workflow/);
  assert.doesNotMatch(noDemoFiles[noDemoWorkflowPanel], /Fulfill order 1042/);
  const noDemoRoot = path.join(scratch, "no-demo");
  materialize(noDemoProject, noDemoRoot, installedModules);
  run(npm, ["run", "build"], noDemoRoot);
  check(noDemoRoot, installedCli, noDemoProject.entries);
  console.log("PASS XState alone generates its runtime without demos, Query or Zustand; only its unused optional user-event dev dependency is reported");

  const noStarterDesign = createInstalledSeedDesign({
    runtime: "react-vite", featureNames: ["orders"], applications,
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
  });
  const noStarterProject = createSeedProject(noStarterDesign);
  assert.deepEqual(noStarterProject.entries.filter((entry) => entry.contentKind === "starter" || entry.contentKind === "example"), []);
  const noStarterRoot = path.join(scratch, "active-integrations-no-starters");
  materialize(noStarterProject, noStarterRoot, installedModules);
  run(npm, ["run", "build"], noStarterRoot);
  check(noStarterRoot, installedCli, noStarterProject.entries, noStarterDependencies(noStarterProject), {
    expectedRuleIds: ["API-029", "API-031", "STATE-014", "STATE-018", "STATE-020"],
  });
  console.log("PASS active Query, Zustand, XState and repository-state selections report exactly the five missing definition IDs with starters and examples disabled");

  for (const preset of getSeedPresets()) {
    const presetProject = createSeedProject(createSeedDesignFromPreset(preset.id, {
      selection: { starters: false, examples: [] },
    }));
    assert.deepEqual(presetProject.entries.filter((entry) => entry.contentKind === "starter" || entry.contentKind === "example"), [],
      `${preset.id} should honor the disabled starter/example selections`);
    const presetRoot = path.join(scratch, `preset-${preset.id}-no-starters`);
    materialize(presetProject, presetRoot, installedModules);
    run(npm, ["run", "build"], presetRoot);
    const presetMissingDefinitions = {
      "warehouse-management": ["API-029", "API-031", "STATE-014", "STATE-016", "STATE-020"],
      "point-of-sale": ["API-029", "API-031", "STATE-014", "STATE-016"],
    };
    assert.ok(preset.id in presetMissingDefinitions, `${preset.id} has an explicit no-starters definition expectation`);
    check(presetRoot, installedCli, presetProject.entries, noStarterDependencies(presetProject), {
      expectedRuleIds: presetMissingDefinitions[preset.id],
    });
    console.log(`PASS ${preset.id} preset builds/checks without starters or examples and reports its exact missing definition IDs`);

    const examplesOnlyProject = createSeedProject(createSeedDesignFromPreset(preset.id, {
      selection: { starters: false },
    }));
    const exampleFiles = examplesOnlyProject.entries.filter((entry) => entry.kind === "file" && entry.contentKind === "example");
    assert.ok(exampleFiles.length > 0, `${preset.id} should retain its selected examples when starters are disabled`);
    assert.equal(examplesOnlyProject.entries.some((entry) => entry.contentKind === "starter"), false,
      `${preset.id} should not emit starter entries when starters are disabled`);
    for (const entry of exampleFiles) {
      assert.ok(entry.exampleSet, `${entry.path} should identify its selected example set`);
      assert.ok(Array.isArray(entry.provenance) && entry.provenance.some((origin) =>
        origin.kind === "example" && origin.id === entry.exampleSet), `${entry.path} should carry example provenance`);
      assert.match(path.basename(entry.path), /^_.+\.example\./,
        `${entry.path} should name its artifact and retain identity in metadata`);
    }
    const examplesOnlyRoot = path.join(scratch, `preset-${preset.id}-examples-no-starters`);
    materialize(examplesOnlyProject, examplesOnlyRoot, installedModules);
    run(npm, ["run", "build"], examplesOnlyRoot);
    check(examplesOnlyRoot, installedCli, examplesOnlyProject.entries, noStarterDependencies(examplesOnlyProject, { examples: true }));
    console.log(`PASS ${preset.id} selected examples build/check without starter content`);
  }

  const preservedSources = new Map(Object.entries(noDemoFiles).filter(([relative]) => relative.startsWith("web/client/")));
  const manifestPath = path.join(noDemoRoot, "web/client/package.json");
  for (const engine of ["custom", "xstate"]) {
    if (engine === "xstate") {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      delete manifest.dependencies.xstate;
      delete manifest.dependencies["@xstate/react"];
      write(noDemoRoot, "web/client/package.json", JSON.stringify(manifest, null, 2));
    }
    write(noDemoRoot, "configure-state.request.json", JSON.stringify({
      kind: "configure-state", scope: { kind: "application", applicationId: "client" },
      feature: "orders", decisions: { "workflow-engine": engine },
    }, null, 2));
    const command = (args) => JSON.parse(run(process.execPath, [installedCli, ...args, "--format", "json", "--full"], noDemoRoot));
    const configPath = path.join(noDemoRoot, ".monoatlas/config.yaml");
    const configBefore = fs.readFileSync(configPath, "utf8");
    const manifestBefore = fs.readFileSync(manifestPath, "utf8");
    const planName = `configure-${engine}.plan.json`;
    const plan = command(["plan", "configure-state.request.json", "--save", planName]);
    assert.equal(plan.status, "requires-work");
    assert.equal(plan.executable, false);
    assert.ok(plan.tasks.length > 0);
    assert.equal(fs.readFileSync(configPath, "utf8"), configBefore);
    assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestBefore);
    assert.equal(command(["validate-plan", planName]).valid, true);
    assert.equal(command(["apply", planName, "--dry-run"]).status, "dry-run");
    assert.equal(fs.readFileSync(configPath, "utf8"), configBefore);
    assert.equal(fs.readFileSync(manifestPath, "utf8"), manifestBefore);
    const application = command(["apply", planName]);
    assert.equal(application.ok, true);
    assert.equal(application.status, "requires-work");
    assert.equal(application.verification.status, "not-run");
    const appliedDependencies = JSON.parse(fs.readFileSync(manifestPath, "utf8")).dependencies;
    for (const name of ["xstate", "@xstate/react"]) {
      assert.ok(appliedDependencies[name], "removal preserves declarations; activation declares missing packages");
    }
    for (const [relative, content] of preservedSources) {
      assert.equal(fs.readFileSync(path.join(noDemoRoot, relative), "utf8"), content,
        `configure-state must preserve implementation ${relative}`);
    }
    const repeated = command(["apply", planName]);
    assert.equal(repeated.alreadyApplied, true);
    assert.equal(repeated.status, "requires-work");
    assert.equal(fs.existsSync(path.join(noDemoRoot, "package-lock.json")), false,
      "applying a plan must not install dependencies");
  }
  console.log("PASS installed configure-state removal/activation preserves implementation and manual tasks and declares dependencies without installing");

  write(appRoot, "client/src/features/orders/infrastructure/workflow-effects/deferred-workflow.ts", `import type { WorkflowInput } from "@/features/orders/application/state/workflows/_order-fulfillment.types.example.js";

interface PendingOperation {
  readonly signal: AbortSignal;
  readonly resolve: (value: string) => void;
}

export function createDeferredWorkflowEffect(onChange: () => void): {
  readonly execute: WorkflowInput["executeWorkflow"];
  readonly operations: PendingOperation[];
  readonly release: () => void;
} {
  const operations: PendingOperation[] = [];
  const execute: WorkflowInput["executeWorkflow"] = (_request, _attempt, signal) => new Promise((resolve) => {
    operations.push({ signal, resolve });
    signal.addEventListener("abort", onChange, { once: true });
    onChange();
  });
  return { execute, operations, release: () => {
    for (const operation of operations) {
      operation.signal.removeEventListener("abort", onChange);
      operation.resolve("Late completion");
    }
  } };
}
`);
  write(appRoot, "client/src/features/orders/composition/workflow-acceptance.tsx", `import { useState } from "react";

import { WorkflowProvider } from "@/features/orders/composition/_order-fulfillment-runtime.example.js";
import { createDeferredWorkflowEffect } from "@/features/orders/infrastructure/workflow-effects/deferred-workflow.js";
import { OrderFulfillmentPanel } from "@/features/orders/ui/components/_order-fulfillment.example.js";

import type { ReactElement } from "react";

export function WorkflowLifecycleProbe(): ReactElement {
  const [, setRevision] = useState(0);
  const [effect] = useState(() => createDeferredWorkflowEffect(() => setRevision((value) => value + 1)));
  const [mount, setMount] = useState(0);
  const [visible, setVisible] = useState(true);
  const [released, setReleased] = useState(0);
  return <section aria-label="Workflow lifecycle probe">
    <output data-testid="operation-count">{effect.operations.length}</output>
    <output data-testid="abort-count">{effect.operations.filter((operation) => operation.signal.aborted).length}</output>
    <output data-testid="released-count">{released}</output>
    <button type="button" onClick={() => setMount((value) => value + 1)}>Remount actor</button>
    <button type="button" onClick={() => setVisible((value) => !value)}>Toggle actor</button>
    <button type="button" onClick={() => { effect.release(); setReleased((value) => value + 1); }}>Release pending operations</button>
    {visible && <WorkflowProvider key={mount} executeWorkflow={effect.execute}><OrderFulfillmentPanel /></WorkflowProvider>}
  </section>;
}
`);
  write(appRoot, "client/src/features/orders/index.ts", `${files["client/src/features/orders/index.ts"]}
export { WorkflowLifecycleProbe } from "@/features/orders/composition/workflow-acceptance.js";
`);
  write(appRoot, "client/src/app/main.ts", `import { createElement, Fragment, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { ApplicationProviders } from "@/app/providers/_query-client-provider.example.js";

import { FeatureOrderDraftScope, FeatureOrderFulfillmentScope, GreetingFeature, OrdersFeature, WorkflowLifecycleProbe } from "@/features/orders/index.js";
import "@/shared/ui/styles/globals.css";

import type { ReactElement } from "react";

function FeatureInstance({ id, scopeKey }: { readonly id: string; readonly scopeKey: string }): ReactElement {
  return createElement("div", { "data-testid": id },
    createElement(FeatureOrderFulfillmentScope, { key: scopeKey },
      createElement(FeatureOrderDraftScope, null,
        createElement(Fragment, null, createElement(GreetingFeature), createElement(OrdersFeature)))));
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
        createElement(WorkflowLifecycleProbe))));
}
const container = document.getElementById("root");
if (!container) throw new Error("The root element is missing from index.html.");
createRoot(container).render(createElement(App));
`);
  write(appRoot, "client/tests/e2e/xstate-runtime.e2e.test.ts", `/*
 * @scenario-id acceptance-xstate-runtime
 * @targets application:client
 * @scenario Mounted workflow actors progress independently beside other application state.
 * @flow Browser workflow actions → actor state transitions → rendered feature views.
 * @expect Workflow instances remain independent from cache and draft state.
 */
import { expect, test } from "@playwright/test";

test("workflow transitions and mounted actors remain independent of Query cache and Zustand drafts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const first = page.getByTestId("instance-a");
  const second = page.getByTestId("instance-b");
  const firstWorkflow = first.getByRole("region", { name: "orders order fulfillment" });
  const secondWorkflow = second.getByRole("region", { name: "orders order fulfillment" });
  const firstDraft = first.getByLabel("Delivery instructions");
  const secondDraft = second.getByLabel("Delivery instructions");
  const firstOrders = first.getByRole("region", { name: "orders orders" });
  const secondOrders = second.getByRole("region", { name: "orders orders" });
  await expect(firstOrders.getByText("Workshop materials")).toBeVisible();
  await expect(secondOrders.getByText("Workshop materials")).toBeVisible();
  await firstDraft.fill("draft-one");
  await secondDraft.fill("draft-two");
  await firstWorkflow.getByRole("button", { name: "Fulfill order 1042" }).click();
  await expect(firstWorkflow.getByRole("status")).toHaveText("success: Order order-1042 fulfilled.");
  await expect(secondWorkflow.getByRole("status")).toHaveText("idle");
  await firstWorkflow.getByRole("button", { name: "Fulfill order 1007" }).click();
  await expect(firstWorkflow.getByRole("status")).toHaveText("failure");
  await expect(firstWorkflow.getByRole("alert")).toContainText("Inventory confirmation timed out");
  await firstWorkflow.getByRole("button", { name: "Retry fulfillment" }).click();
  await expect(firstWorkflow.getByRole("status")).toHaveText("success: Order retry-order-1007 fulfilled.");
  await expect(firstWorkflow.getByRole("alert")).toHaveCount(0);
  await expect(secondWorkflow.getByRole("status")).toHaveText("idle");

  await firstOrders.getByRole("button", { name: "Mark ready" }).first().click();
  await expect(firstOrders.getByText("Order status saved.")).toBeVisible();
  await expect(firstOrders.getByText("Ready").first()).toBeVisible();
  await expect(secondOrders.getByText("Ready").first()).toBeVisible();
  await expect(firstDraft).toHaveValue("draft-one");
  await expect(secondDraft).toHaveValue("draft-two");
  await expect(firstWorkflow.getByRole("status")).toHaveText("success: Order retry-order-1007 fulfilled.");
  await expect(secondWorkflow.getByRole("status")).toHaveText("idle");

  await secondWorkflow.getByRole("button", { name: "Fulfill order 1042" }).click();
  await expect(secondWorkflow.getByRole("status")).toHaveText("success: Order order-1042 fulfilled.");
  await page.getByTestId("remount-first").click();
  await expect(firstWorkflow.getByRole("status")).toHaveText("idle");
  await expect(firstDraft).toHaveValue("");
  await expect(secondDraft).toHaveValue("draft-two");
  await expect(secondWorkflow.getByRole("status")).toHaveText("success: Order order-1042 fulfilled.");
  await expect(firstOrders.getByText("Ready").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("cancel, remount and unmount abort in-flight effects and ignore late resolutions", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const probe = page.getByRole("region", { name: "Workflow lifecycle probe" });
  const status = probe.getByRole("region", { name: "orders order fulfillment" }).getByRole("status");
  const start = probe.getByRole("button", { name: "Fulfill order 1042" });
  const release = async (): Promise<void> => {
    await probe.getByRole("button", { name: "Release pending operations" }).click();
    // Drain promise continuations before inspecting state: an old invocation must not win the race.
    await page.evaluate(async () => { await Promise.resolve(); await Promise.resolve(); });
  };
  await start.click();
  await expect(status).toHaveText("running");
  await expect(probe.getByTestId("operation-count")).toHaveText("1");
  await probe.getByRole("button", { name: "Cancel fulfillment" }).click();
  await expect(status).toHaveText("cancelled");
  await expect(probe.getByTestId("abort-count")).toHaveText("1");
  await release();
  await expect(status).toHaveText("cancelled");
  await start.click();
  await expect(probe.getByTestId("operation-count")).toHaveText("2");
  await expect(status).toHaveText("running");
  await probe.getByRole("button", { name: "Remount actor" }).click();
  await expect(status).toHaveText("idle");
  await expect(probe.getByTestId("abort-count")).toHaveText("2");
  await release();
  await expect(status).toHaveText("idle");
  await start.click();
  await expect(probe.getByTestId("operation-count")).toHaveText("3");
  await probe.getByRole("button", { name: "Toggle actor" }).click();
  await expect(status).toHaveCount(0);
  await expect(probe.getByTestId("abort-count")).toHaveText("3");
  await release();
  await probe.getByRole("button", { name: "Toggle actor" }).click();
  await expect(status).toHaveText("idle");
  await start.click();
  await expect(probe.getByTestId("operation-count")).toHaveText("4");
  await release();
  await expect(status).toHaveText("success: Late completion");
  await expect(probe.getByTestId("abort-count")).toHaveText("3");
  await expect(probe.getByTestId("released-count")).toHaveText("4");
  expect(errors).toEqual([]);
});
`);
  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries, [], {
    additionalParticipantFiles: ["client/tests/e2e/xstate-runtime.e2e.test.ts"],
  });
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1", "tests/e2e/xstate-runtime.e2e.test.ts"], appRoot);
  console.log("PASS browser transitions, instance isolation, Query/Zustand independence, AbortSignal cleanup and ignored late completions");
  passed = true;
} finally {
  if (passed && process.env.MONOATLAS_KEEP_ACCEPTANCE !== "1") fs.rmSync(scratch, { recursive: true, force: true });
  else console.log(`Acceptance workspace retained at ${scratch}`);
}

