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
import { loadSeedConfiguration } from "./fixtures/seeded-configuration.mjs";

const repository = fileURLToPath(new URL("../../", import.meta.url));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-global-state-acceptance-"));
const installer = path.join(scratch, "installer");
const appRoot = path.join(scratch, "generated-app");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const localCli = path.join(repository, "packages/cli/bin/matlas.js");
let passed = false;

function run(executable, args, cwd, status = 0, timeout = 240_000) {
  const result = spawnSync(executable, args, {
    cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, status, `${executable} ${args.join(" ")} exited ${result.status}\n${result.stdout}\n${result.stderr}`);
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
    if (entry.kind === "directory") fs.mkdirSync(path.join(directory, entry.path), { recursive: true });
    else if (entry.kind === "file") write(directory, entry.path, entry.content);
  }
  fs.symlinkSync(installedModules, path.join(directory, "node_modules"), "junction");
  run("git", ["init", "--quiet"], directory);
}

function check(directory, cli, projection, { additionalParticipantFiles = [], additionalDiagnosticKeys = [] } = {}) {
  const result = spawnSync(process.execPath, [cli, "check", "--format", "json", "--full"], {
    cwd: directory, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 240_000,
    env: { ...process.env, CI: "1", NO_COLOR: "1" },
  });
  if (result.error) throw result.error;
  assert.ok(result.status === 0 || result.status === 1, `MonoAtlas check exited ${result.status}\n${result.stderr}`);
  const report = JSON.parse(result.stdout);
  assertSeedProviderOutcome(report, { root: directory, projections: [projection], additionalParticipantFiles, additionalDiagnosticKeys });
}

function withIsolationHarness(project) {
  const panel = project.entries.find((entry) => entry.path === "client/src/app/global-state-panel.tsx");
  assert.ok(panel, "generated global-state panel is available to the isolation fixture");
  const harness = `import { useState } from "react";

import { GlobalStatePanel } from "@/app/global-state-isolated-panel.js";
import { GlobalStateProvider } from "@/app/providers/global-state/global-state-provider.js";

import type { ReactElement } from "react";

export function GlobalStateTestHarness(): ReactElement {
  const [mounted, setMounted] = useState(true);
  return <section aria-label="Provider isolation demo">
    <h2>Provider isolation</h2>
    <button type="button" onClick={() => setMounted((value) => !value)}>{mounted ? "Unmount isolated provider" : "Remount isolated provider"}</button>
    {mounted && <GlobalStateProvider><GlobalStatePanel /></GlobalStateProvider>}
  </section>;
}
`;
  const entries = project.entries.map((entry) => entry.path === "client/src/app/main.ts"
    ? { ...entry, content: entry.content
      .replace("import { GlobalStateProvider", 'import { GlobalStateTestHarness } from "@/app/global-state-test-harness.js";\nimport { GlobalStateProvider')
      .replace("createElement(GlobalStateWorkspaceStatus, null),", "createElement(GlobalStateWorkspaceStatus, null),\n    createElement(GlobalStateTestHarness, null),") }
    : entry);
  entries.push({ ...panel, path: "client/src/app/global-state-isolated-panel.tsx", content: panel.content
    .replaceAll("workspace-main", "workspace-isolated")
    .replaceAll("Shared workspace state", "Isolated workspace state")
    .replaceAll("Shared workspace", "Isolated workspace")
    .replace(/\nexport function GlobalStateWorkspaceStatus\(\): ReactElement \{[\s\S]*$/, "") });
  entries.push({ path: "client/src/app/global-state-test-harness.tsx", kind: "file", content: harness });
  return { ...project, entries };
}

try {
  fs.mkdirSync(installer, { recursive: true });
  run("git", ["init", "--quiet"], installer);
  const { createSeedDesign } = await import("@monoatlas/analyzer/architecture");
  const options = {
    runtime: "react-vite", featureNames: ["orders", "billing"],
    architecture: { extensions: { "global-state": true } },
    selection: { starters: true },
  };
  fs.writeFileSync(path.join(installer, "design.json"), `${JSON.stringify(createSeedDesign(options), null, 2)}\n`);
  run(process.execPath, [localCli, "seed", "--design", "design.json", "--format", "json"], installer);

  const tarballs = ["analyzer", "cli"].map(name => packageArchive(name, scratch).filename);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs], installer);

  const installedModules = path.join(installer, "node_modules");
  const installerRequire = createRequire(path.join(installer, "package.json"));
  const installedCli = path.join(installedModules, "@monoatlas/cli/bin/matlas.js");
  const configApi = installerRequire("@monoatlas/analyzer/config");
  const { createSeedDesign: createInstalledSeedDesign, createSeedProject } = await import(pathToFileURL(
    installerRequire.resolve("@monoatlas/analyzer/architecture")).href);

  const lifecycleRoot = path.join(scratch, "installed-cli-lifecycle");
  fs.mkdirSync(lifecycleRoot, { recursive: true });
  run("git", ["init", "--quiet"], lifecycleRoot);
  const lifecycleDesign = createInstalledSeedDesign({ runtime: "react-vite", featureNames: ["orders"] });
  write(lifecycleRoot, "design.json", `${JSON.stringify(lifecycleDesign, null, 2)}\n`);
  run(process.execPath, [installedCli, "seed", "--design", "design.json", "--format", "json"], lifecycleRoot);
  const featureConfigBefore = loadSeedConfiguration(configApi, lifecycleRoot).authored.applications?.client?.architecture?.features;
  const optionsOutput = run(process.execPath, [installedCli, "options", "client/src/app/state", "--format", "json", "--full"], lifecycleRoot);
  assert.match(optionsOutput, /global-state-engine/);

  write(lifecycleRoot, "enable-global-state.json", JSON.stringify({
    kind: "configure-state", scope: { kind: "application", applicationId: "client" }, extensions: { "global-state": true },
    decisions: { "global-state-engine": "react", "global-state-selectors": "colocated" },
  }));
  run(process.execPath, [installedCli, "plan", "enable-global-state.json", "--format", "json", "--save", "enable-global-state.plan.json"], lifecycleRoot);
  run(process.execPath, [installedCli, "validate-plan", "enable-global-state.plan.json"], lifecycleRoot);
  run(process.execPath, [installedCli, "apply", "enable-global-state.plan.json"], lifecycleRoot);
  const stateFile = path.join(lifecycleRoot, "client/src/app/state/store/state.ts");
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, "// Existing repository state implementation stays under application control.\n");

  write(lifecycleRoot, "directory-selectors.json", JSON.stringify({
    kind: "configure-state", scope: { kind: "application", applicationId: "client" }, extensions: { "global-state": true },
    decisions: { "global-state-selectors": "directory" },
  }));
  const selectorPlanOutput = run(process.execPath, [installedCli, "plan", "directory-selectors.json", "--format", "json", "--full", "--save", "directory-selectors.plan.json"], lifecycleRoot);
  const selectorPlan = JSON.parse(fs.readFileSync(path.join(lifecycleRoot, "directory-selectors.plan.json"), "utf8"));
  const consumerTask = selectorPlan.tasks?.find((task) => task.code === "state-consumers");
  const lifecycleTask = selectorPlan.tasks?.find((task) => task.code === "state-lifecycle");
  assert.ok(consumerTask, "selector plan reports state-consumers guidance");
  assert.ok(lifecycleTask, "selector plan reports state-lifecycle guidance");
  assert.ok(consumerTask.files.includes("client/src/app/state/store/state.ts"), "consumer guidance includes the preserved existing state implementation");
  assert.match(selectorPlanOutput, /state-consumers/);
  assert.match(selectorPlanOutput, /state-lifecycle/);
  run(process.execPath, [installedCli, "validate-plan", "directory-selectors.plan.json"], lifecycleRoot);
  run(process.execPath, [installedCli, "apply", "directory-selectors.plan.json"], lifecycleRoot);
  assert.equal(fs.existsSync(path.join(lifecycleRoot, "client/src/app/state/selectors")), false,
    "directory selector decision does not require an empty optional boundary");
  assert.equal(loadSeedConfiguration(configApi, lifecycleRoot).authored.applications.client.architecture.decisions["global-state-selectors"], "directory");
  assert.equal(fs.readFileSync(stateFile, "utf8"), "// Existing repository state implementation stays under application control.\n");
  assert.deepEqual(loadSeedConfiguration(configApi, lifecycleRoot).authored.applications.client.architecture.features, featureConfigBefore,
    "repository global-state changes preserve feature-level settings");
  const project = withIsolationHarness(createSeedProject(createInstalledSeedDesign(options)));
  const files = Object.fromEntries(project.entries.filter((entry) => entry.kind === "file")
    .map((entry) => [entry.path, entry.content]));
  assert.match(files["client/src/app/main.ts"], /import { GlobalStateProvider }/);
  assert.match(files["client/src/app/main.ts"], /createElement\(Feature0/);
  assert.match(files["client/src/app/main.ts"], /createElement\(GreetingFeature/);
  assert.equal((files["client/src/app/main.ts"].match(/import { GlobalStateProvider }/g) ?? []).length, 1);

  const testRoot = `${project.design.paths.tests}/e2e`;
  write(appRoot, `${testRoot}/global-state.e2e.test.ts`, `/*
 * @scenario-id acceptance-global-state-runtime
 * @targets application:client
 * @scenario Shared workspace state resets when the application remounts.
 * @flow Browser selections → repository provider → shared feature state.
 * @expect Workspace status and compact-mode state are visible and recover after remount.
 */
import { expect, test } from "@playwright/test";

test("repository state is shared above feature views and resets on remount", async ({ page }) => {
  await page.goto("/");
  const state = page.getByRole("region", { name: "Shared workspace state" });
  await expect(state.getByRole("status")).toHaveText("No workspace selected");
  await expect(page.getByLabel("Workspace status")).toHaveText("No workspace selected");
  await state.getByRole("button", { name: "Select workspace" }).click();
  await expect(state.getByRole("status")).toHaveText("Selected: workspace-main");
  await expect(page.getByLabel("Workspace status")).toHaveText("Selected: workspace-main");
  await state.getByRole("button", { name: "Toggle compact sidebar" }).click();
  await expect(state.getByText("Compact sidebar is on")).toBeVisible();

  const isolation = page.getByRole("region", { name: "Provider isolation demo" });
  const isolated = isolation.getByRole("region", { name: "Isolated workspace state" });
  await isolated.getByRole("button", { name: "Select workspace" }).click();
  await expect(isolated.getByRole("status")).toHaveText("Selected: workspace-isolated");
  await expect(state.getByRole("status")).toHaveText("Selected: workspace-main");
  await isolation.getByRole("button", { name: "Unmount isolated provider" }).click();
  await expect(isolation.getByRole("region", { name: "Isolated workspace state" })).toHaveCount(0);
  await expect(state.getByRole("status")).toHaveText("Selected: workspace-main");
  await isolation.getByRole("button", { name: "Remount isolated provider" }).click();
  await expect(isolation.getByRole("region", { name: "Isolated workspace state" }).getByRole("status"))
    .toHaveText("No workspace selected");

  const orders = page.getByRole("region", { name: "orders greeting" });
  const billing = page.getByRole("region", { name: "billing greeting" });
  await orders.getByRole("textbox", { name: "Name" }).fill("Ada");
  await orders.getByRole("button", { name: "Greet" }).click();
  await expect(orders.getByRole("status")).toHaveText("Hello, Ada!");
  await expect(billing.getByRole("status")).toHaveText("");
  await state.getByRole("button", { name: "Reset shared state" }).click();
  await expect(state.getByRole("status")).toHaveText("No workspace selected");
  await expect(state.getByText("Compact sidebar is off")).toBeVisible();
  await expect(orders.getByRole("status")).toHaveText("Hello, Ada!");

  await page.reload();
  await expect(page.getByRole("region", { name: "Shared workspace state" }).getByRole("status"))
    .toHaveText("No workspace selected");
});
`);
  materialize(project, appRoot, installedModules);
  await assignIsolatedPlaywrightPort(path.join(appRoot, project.design.applications.client.root));
  run(npm, ["run", "build"], appRoot);
  check(appRoot, installedCli, project.entries, {
    additionalParticipantFiles: [`${testRoot}/global-state.e2e.test.ts`],
  });
  run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"], appRoot);
  run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"], appRoot);
  run(npm, ["install", "--no-audit", "--no-fund", "--no-save", "--no-package-lock",
    ...(process.env.MONOATLAS_ACCEPTANCE_OFFLINE === "1" ? ["--offline"] : []), ...tarballs, "zustand@5.0.15"], installer);

  const variants = [
    ["react-directory", { "global-state-selectors": "directory" }],
    ["zustand-colocated-hooks", { "global-state-engine": "zustand", "global-state-selectors": "colocated", "global-state-binding": "hooks", "global-state-access": "actions" }],
    ["zustand-directory-hooks", { "global-state-engine": "zustand", "global-state-selectors": "directory", "global-state-binding": "hooks", "global-state-access": "direct", "global-state-subscriptions": "atomic" }],
    ["zustand-colocated-direct", { "global-state-engine": "zustand", "global-state-selectors": "colocated", "global-state-binding": "direct", "global-state-access": "actions" }],
    ["zustand-directory-direct", { "global-state-engine": "zustand", "global-state-selectors": "directory", "global-state-binding": "direct", "global-state-access": "direct", "global-state-subscriptions": "atomic" }],
  ];
  for (const [name, decisions] of variants) {
    const variantProject = withIsolationHarness(createSeedProject(createInstalledSeedDesign({
      ...options,
      architecture: { extensions: { "global-state": true }, decisions },
    })));
    const variantRoot = path.join(scratch, name);
    materialize(variantProject, variantRoot, installedModules);
    if (name === "zustand-colocated-hooks" || name === "zustand-directory-direct") {
      await assignIsolatedPlaywrightPort(path.join(variantRoot, variantProject.design.applications.client.root));
    }
    run(npm, ["run", "build"], variantRoot);
    check(variantRoot, installedCli, variantProject.entries);
    if (name === "zustand-colocated-hooks" || name === "zustand-directory-direct") {
      write(variantRoot, `${variantProject.design.paths.tests}/e2e/global-state.e2e.test.ts`,
        fs.readFileSync(path.join(appRoot, `${testRoot}/global-state.e2e.test.ts`), "utf8"));
      run(npm, ["test", "--workspace", "@monoatlas/client", "--", "--maxWorkers=1"], variantRoot);
      run(npm, ["run", "test:e2e", "--workspace", "@monoatlas/client", "--", "--workers=1"], variantRoot);
    }
  }
  const mixedComposition = createSeedProject(createInstalledSeedDesign({
    runtime: "react-vite", featureNames: ["orders", "billing"],
    architecture: {
      extensions: { "global-state": true },
      decisions: { "global-state-engine": "zustand" },
      features: {
        orders: { extensions: { "client-state": true }, decisions: { "state-engine": "zustand" } },
        billing: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "react" } },
      },
    },
  }));
  const mixedRoot = path.join(scratch, "zustand-global-with-feature-state");
  materialize(mixedComposition, mixedRoot, installedModules);
  run(npm, ["run", "build"], mixedRoot);
  check(mixedRoot, installedCli, mixedComposition.entries, {
    additionalDiagnosticKeys: [
      "client/package.json:DEPS-001",
      "client/src/app/state/store:STATE-018",
      "client/src/features/orders/application/state/store:STATE-014",
      "client/src/features/billing/ui/state/store:STATE-016",
    ],
  });
  passed = true;
  console.log("PASS installed React and Zustand variants build/check; React and Zustand browser consumers share a provider, nested providers isolate and reset independently, mixed feature state composes, and installed CLI plans preserve existing code and feature settings");
} finally {
  if (passed) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`Global-state acceptance artifacts retained at ${scratch}`);
}
