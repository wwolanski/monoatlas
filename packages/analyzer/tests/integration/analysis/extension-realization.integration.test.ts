/*
 * @scenario-id monoatlas-analyzer-extension-realization
 * @targets package:analyzer
 * @scenario Check an active portable UI obligation against the owner's production inventory.
 * @flow Resolve package declarations → inspect the expected role → analyze absent, valid, excluded and unreadable sources.
 * @expect Missing implementations have one diagnostic for the owned role, with independent execution and control states.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ProviderContext, WorkspaceInventory } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { checkWorkspaceExtensionRealization } from "#src/features/analysis/composition/workspace-extension-realization.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { createPortableArchitecture, materializeArchitecture, packageLayerDefaults, portableArchitectureIssue, resolveRepositoryModel } from "#src/features/architecture/index.js";
import { getRepositoryModelReference, inspectRepositoryModelReference } from "#src/features/architecture/inspection.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const ruleId = "STRUCTURE-015";
const rootPaths: string[] = [];
const boundary = "packages/lib/src/features/orders/ui";
const neighbor = "packages/lib/src/features/backoffice/ui";

afterEach(() => {
  for (const root of rootPaths.splice(0)) fs.rmSync(root, { force: true, recursive: true });
});

function fixture(active = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-extension-realization-"));
  rootPaths.push(root);
  const declaration = repositoryModelConfig({
    apps: [], servers: [], unmanaged: [],
    packages: [{ id: "lib", workspaceId: "lib", root: "packages/lib", name: "@example/lib", capabilities: ["browser"] }],
  });
  const portable = createPortableArchitecture({ ui: active });
  Object.assign(declaration.packages.lib.policy, {
    layout: "feature-layered", layers: packageLayerDefaults(true),
    features: {
      orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable },
      backoffice: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable: createPortableArchitecture({ ui: true }) },
    },
  });
  const model = resolveRepositoryModel(declaration);
  const { owner } = model.packages[0];
  const inventory: WorkspaceInventory = {
    nodes: [{ id: "lib", root: "packages/lib", owner, managed: true }], files: [], issues: [], excluded: [],
  };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [] };
  const input: ProviderContext = { root, config: { ...declaration, model }, command: "check", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model, inventory, graph }) };
  const write = (file: string, value: string, testOnly = false) => {
    fs.mkdirSync(path.dirname(path.resolve(root, file)), { recursive: true });
    fs.writeFileSync(path.resolve(root, file), value);
    if (!inventory.files.some((entry) => entry.path === file)) inventory.files.push({ path: file, workspaceId: "lib", owner, testOnly });
  };
  return { input, write, declaration };
}

describe("A07 active extension obligations without source files", () => {
  it("uses the same application identity for missing, present and repaired UI", () => {
    const { input, write, declaration } = fixture();
    const reference = getRepositoryModelReference(declaration);
    const inspection = inspectRepositoryModelReference(reference, boundary);
    const application = inspection.ruleApplications.find((entry) => entry.ruleId === ruleId);
    expect(application).toMatchObject({
      applicability: "applicable", execution: { status: "not-run" },
      repositoryOwner: { kind: "package", packageId: "lib", feature: "orders" },
      target: { paths: [boundary] },
    });
    const run = () => checkWorkspaceExtensionRealization(input);
    const orderDiagnostics = () => run().diagnostics.filter(({ location }) => location?.file === boundary);
    expect(orderDiagnostics()).toMatchObject([{ ruleId, severity: "error", location: { file: boundary },
      evidence: { ruleApplicationId: application?.id, expectedPath: boundary, assessment: { outcome: "missing" } } }]);
    expect(orderDiagnostics()[0].message).toContain("configured UI layer");
    const view = `${boundary}/Panel.ts`;
    write(view, "export type Panel = { label: string };");
    write(`${boundary}/Panel.unit.test.ts`, "export function Panel() { return \"Panel\"; }", true);
    write("packages/lib/src/features/orders/application/Panel.ts", "export function Panel() { return \"Panel\"; }");
    expect(orderDiagnostics()).toHaveLength(1);
    write(view, "export function Panel() { return \"Panel\"; }");
    const repaired = run();
    expect(repaired.diagnostics).toMatchObject([{ ruleId, location: { file: neighbor } }]);
    expect(repaired.execution).toContainEqual(expect.objectContaining({
      ruleId, ruleApplicationId: application?.id, status: "completed", scope: {
        kind: "paths", paths: [boundary, view], coverage: "observed", description: `Observed Panel in ${view}.`,
      },
    }));
  });

  it("honors severity and one expected-path exception and records global disable and command exclusion", () => {
    const { input } = fixture();
    const rules = (settings: object) => {
      input.config.model = { ...input.config.model, tooling: { ...input.config.model.tooling, rules: { [ruleId]: settings } } };
    };
    rules({ severity: "warning", exceptions: [boundary] });
    const isolated = checkWorkspaceExtensionRealization(input);
    expect(isolated.diagnostics).toMatchObject([{ ruleId, severity: "warning", location: { file: neighbor } }]);
    expect(isolated.execution.find(({ status }) => status === "excepted")).toMatchObject({
      owner: { kind: "package", feature: "orders" }, scope: { coverage: "unknown", paths: [] },
    });
    rules({ enabled: false });
    const disabled = checkWorkspaceExtensionRealization(input);
    expect(disabled.diagnostics).toEqual([]);
    expect(disabled.execution.map(({ status }) => status)).toEqual(["disabled", "disabled"]);
    rules({ enabled: true });
    input.eslintArgs = ["--eslint-only"];
    expect(checkWorkspaceExtensionRealization(input).execution.map(({ status }) => status)).toEqual(["command-excluded", "command-excluded"]);
    input.eslintArgs = ["--checks-only"];
    expect(checkWorkspaceExtensionRealization(input).diagnostics).toHaveLength(2);
  });

  it("keeps an inactive requirement and a failed observation separate from absence", () => {
    const { input, write } = fixture(false);
    const view = `${neighbor}/Panel.ts`;
    write(view, "export function =");
    const report = checkWorkspaceExtensionRealization(input);
    expect(report.diagnostics).toEqual([]);
    expect(report.unknown).toMatchObject([{ rule: ruleId, path: neighbor }]);
    expect(report.execution).toMatchObject([
      { status: "not-applicable", owner: { feature: "orders" } },
      { status: "completed", scope: { coverage: "unknown", paths: [neighbor, view] }, owner: { feature: "backoffice" } },
    ]);
  });

  it("G06 records native observations in each selected command and skips them in source-lint-only mode", () => {
    const { input } = fixture();
    for (const command of ["check", "lint", "repo"] as const) {
      input.command = command;
      input.eslintArgs = [];
      const report = checkWorkspaceExtensionRealization(input);
      expect(report.diagnostics).toHaveLength(2);
      expect(report.execution.map(({ status, scope }) => [status, scope.coverage])).toEqual([
        ["completed", "observed"], ["completed", "observed"],
      ]);
      input.eslintArgs = ["--checks-only"];
      expect(checkWorkspaceExtensionRealization(input).diagnostics).toHaveLength(2);
      input.eslintArgs = ["--eslint-only"];
      const excluded = checkWorkspaceExtensionRealization(input);
      expect(excluded.diagnostics).toEqual([]);
      expect(excluded.execution.map(({ status, scope }) => [status, scope.coverage])).toEqual([
        ["command-excluded", "unknown"], ["command-excluded", "unknown"],
      ]);
    }
  });
});

it("D01 and D02 require a real definition and a production consumer in the selected feature", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-realization-"));
  rootPaths.push(root);
  const declaration = repositoryModelConfig({
    apps: [{ id: "shop", workspaceId: "shop", root: "apps/shop", units: ["orders", "billing"] }],
    servers: [], packages: [], unmanaged: [],
  });
  declaration.applications.shop.architecture = materializeArchitecture({
    features: {
      orders: { extensions: { "client-state": true }, decisions: { "state-engine": "zustand", "state-binding": "direct" } },
      billing: { extensions: { "client-state": false } },
    },
  }, { featureNames: ["orders", "billing"] })!;
  const model = resolveRepositoryModel(declaration);
  const { owner } = model.applications[0];
  const inventory: WorkspaceInventory = {
    nodes: [{ id: "shop", root: "apps/shop", owner, managed: true }], files: [], issues: [], excluded: [],
  };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [],
    unknown: [{ path: "apps/shop/src/features/billing/ui/resolve.ts", reason: "computed import" }] };
  const input: ProviderContext = { root, config: { ...declaration, model }, command: "check", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model, inventory, graph }) };
  const feature = "apps/shop/src/features/orders";
  const store = `${feature}/application/state/store/model.ts`;
  const hook = `${feature}/ui/hooks/use-model.ts`;
  function write(file: string, value: string, testOnly = false) {
    fs.mkdirSync(path.dirname(path.resolve(root, file)), { recursive: true });
    fs.writeFileSync(path.resolve(root, file), value);
    if (!inventory.files.some(({ path }) => path === file)) inventory.files.push({ path: file, workspaceId: "shop", owner, testOnly });
  }
  const run = () => checkWorkspaceExtensionRealization(input);
  write(store, "// empty role\nexport {};");
  expect(run().diagnostics).toMatchObject([{ ruleId: "STATE-014", location: { file: `${feature}/application/state/store` } }]);
  write(store, 'import { createStore } from "zustand/vanilla"; export const makeStore = () => createStore(() => ({ count: 0 }));');
  write(`${feature}/ui/hooks/use-model.unit.test.ts`, 'import { makeStore } from "../../application/state/store/model.js"; makeStore().getState();', true);
  write(hook, 'import { makeStore } from "../../application/state/store/model.js"; export const useModel = () => makeStore();');
  expect(run().diagnostics).toMatchObject([{ ruleId: "STATE-015", location: { file: store } }]);
  write(hook, 'import { makeStore } from "../../application/state/store/model.js"; const state = makeStore(); export const readCount = () => state.getState().count;');
  expect(run().diagnostics).toEqual([]);
  expect(run().execution).toContainEqual(expect.objectContaining({
    ruleId: "STATE-015", status: "completed", owner: { kind: "business-unit", applicationId: "shop",
      workspaceId: "shop", unitId: "orders" },
    evidence: expect.objectContaining({ assessment: expect.objectContaining({ outcome: "satisfied",
      definition: expect.objectContaining({ path: store }), consumer: expect.objectContaining({ path: hook }),
    }) }),
  }));
  write(hook, "export {};");
  expect(run().diagnostics).toMatchObject([{ ruleId: "STATE-015", location: { file: store } }]);
  input.config.model = { ...input.config.model, applications: [{ ...model.applications[0],
    rules: { "STATE-015": { enabled: false } } }] };
  expect(run().diagnostics).toEqual([]);
  expect(run().execution).toContainEqual(expect.objectContaining({ ruleId: "STATE-015", status: "disabled" }));
});

function clientFixture(apps: NonNullable<Parameters<typeof repositoryModelConfig>[0]>["apps"],
  architecture: NonNullable<Parameters<typeof materializeArchitecture>[0]>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-client-realization-"));
  rootPaths.push(root);
  const declaration = repositoryModelConfig({ apps, servers: [], packages: [], unmanaged: [] });
  for (const app of apps ?? []) declaration.applications[app.id].architecture = materializeArchitecture(architecture, { featureNames: app.units })!;
  const model = resolveRepositoryModel(declaration);
  const inventory: WorkspaceInventory = { nodes: model.applications.map(({ workspaceId: id, root, owner }) => ({ id, root, owner, managed: true })),
    files: [], issues: [], excluded: [] };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [] };
  const input: ProviderContext = { root, config: { ...declaration, model }, command: "check", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model, inventory, graph }) };
  const write = (workspaceId: string, file: string, code: string) => {
    const workspace = inventory.nodes.find(({ id }) => id === workspaceId)!;
    const relative = `${workspace.root}/${file}`;
    fs.mkdirSync(path.dirname(path.resolve(root, relative)), { recursive: true });
    fs.writeFileSync(path.resolve(root, relative), code);
    if (!inventory.files.some(({ path }) => path === relative)) inventory.files.push({ path: relative, workspaceId, owner: workspace.owner });
  };
  return { write, check: () => checkWorkspaceExtensionRealization(input) };
}

const uiImplementations = {
  react: ['import { useState } from "react"; export function useCounter() { return useState(0); }', 'import { useCounter } from "../state/store/model.js"; export function useView() { return useCounter(); }'],
  zustand: ['import { create } from "zustand"; export const useCounter = create(() => ({ value: 0 }));', 'import { useCounter } from "../state/store/model.js"; export function useView() { return useCounter(state => state.value); }'],
  custom: ['export const counter = { getState() { return 1; }, subscribe() {} };', 'import { counter } from "../state/store/model.js"; export function readView() { return counter.getState(); }'],
};

it.each(Object.entries(uiImplementations))("D03 requires owned UI state with %s and permits temporary interaction state", (engine, [definition, consumer]) => {
  const { write, check } = clientFixture([{ id: "shop", workspaceId: "shop", root: "apps/shop", units: ["orders"] }], {
    extensions: { "ui-state": true }, decisions: { "ui-state-engine": engine, "ui-state-binding": "hooks" },
  });
  const unit = "src/features/orders";
  const store = `${unit}/ui/state/store/model.ts`;
  const view = `${unit}/ui/hooks/use-view.ts`;
  write("shop", store, definition);
  write("shop", view, consumer);
  expect(check().diagnostics).toEqual([]);
  expect(check().execution.filter(({ ruleId }) => ruleId === "STATE-016" || ruleId === "STATE-017")).toMatchObject([
    { ruleId: "STATE-016", owner: { unitId: "orders" }, evidence: { assessment: { outcome: "satisfied" } } },
    { ruleId: "STATE-017", owner: { unitId: "orders" }, evidence: { assessment: { outcome: "satisfied" } } },
  ]);
  write("shop", store, "export {};");
  write("shop", `${unit}/application/state/store/model.ts`, definition);
  write("shop", view, 'import { useState } from "react"; export function useDraft() { return useState(0); }');
  expect(check().diagnostics).toMatchObject([{ ruleId: "STATE-016" }]);
  expect(check().execution.find(({ ruleId }) => ruleId === "STATE-017")).toMatchObject({ status: "not-applicable" });
});

it("D04 counts a global store once per application and keeps identically named stores independent", () => {
  const { write, check } = clientFixture([
    { id: "shop", workspaceId: "shop", root: "apps/shop", units: ["orders", "billing"] },
    { id: "admin", workspaceId: "admin", root: "apps/admin", units: ["orders", "billing"] },
  ], { extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand", "global-state-binding": "direct" } });
  const store = "src/app/state/store/model.ts";
  const view = "src/features/orders/composition/feature.ts";
  const definition = 'import { createStore } from "zustand/vanilla"; export const session = createStore(() => ({ value: 0 }));';
  const consumer = 'import { session } from "../../../app/state/store/model.js"; export const value = session.getState().value;';
  write("shop", store, definition);
  write("admin", store, definition);
  write("shop", view, consumer);
  const executions = () => check().execution.filter(({ ruleId }) => ruleId === "STATE-019");
  expect(executions()).toMatchObject([
    { owner: { applicationId: "shop" }, evidence: { assessment: { outcome: "satisfied", consumer: { path: `apps/shop/${view}` } } } },
    { owner: { applicationId: "admin" }, evidence: { assessment: { outcome: "missing" } } },
  ]);
  write("admin", view, consumer);
  expect(check().diagnostics).toEqual([]);
  write("shop", view, "export {};");
  expect(check().diagnostics).toMatchObject([{ ruleId: "STATE-019", location: { file: `apps/shop/${store}` } }]);
});

it("D09 confines portable obligations to the declared package, source roots and server module", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-portable-realization-"));
  rootPaths.push(root);
  const declaration = repositoryModelConfig({ apps: [], unmanaged: [],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: ["flat", "layered", "featured"].map((id) => ({ id, workspaceId: id, root: `packages/${id}`, name: `@example/${id}`, capabilities: ["browser", "node"] })),
  });
  const ui = createPortableArchitecture({ ui: true, react: true });
  const flat = createPortableArchitecture({ react: true }, {}, ["browser", "widgets"]);
  const workflow = createPortableArchitecture({ "workflow-state": true }, { "workflow-engine": "xstate" });
  Object.assign(declaration.packages.flat.policy, { layout: "flat", portable: flat });
  Object.assign(declaration.packages.layered.policy, { layout: "layered", layers: packageLayerDefaults(false), portable: ui });
  Object.assign(declaration.packages.featured.policy, { layout: "feature-layered", layers: packageLayerDefaults(true),
    features: { orders: { portsAndAdapters: false, portsAndAdaptersLayout: null, portable: ui } } });
  Object.assign(declaration.applications.api.architecture.modules.orders, { portable: workflow });
  expect(portableArchitectureIssue(ui, "node-server", "layered")).toMatch(/unavailable in server modules/);
  expect(portableArchitectureIssue(createPortableArchitecture({ react: true }), "package", "layered")).toMatch(/requires a UI role/);

  const model = resolveRepositoryModel(declaration);
  const workspaces = [...model.applications, ...model.packages];
  const inventory: WorkspaceInventory = { nodes: workspaces.map(({ workspaceId: id, root, owner }) => ({ id, root, owner, managed: true })),
    files: [], issues: [], excluded: [] };
  const graph: ProviderContext["graph"] = { nodes: inventory.nodes, edges: [], errors: [], prerequisites: [], unknown: [] };
  const input: ProviderContext = { root, config: { ...declaration, model }, command: "check", projects: [], inventory, graph,
    analysisScope: resolveWorkspaceAnalysisScope({ model, inventory, graph }) };
  const write = (workspaceId: string, file: string, code: string) => {
    const owner = workspaces.find((item) => item.workspaceId === workspaceId)!.owner;
    fs.mkdirSync(path.dirname(path.resolve(root, file)), { recursive: true });
    fs.writeFileSync(path.resolve(root, file), code);
    inventory.files.push({ path: file, workspaceId, owner, testOnly: false });
  };
  const panel = "export function Panel() { return <article />; }";
  const run = () => checkWorkspaceExtensionRealization(input);
  write("flat", "packages/flat/src/off-scope.tsx", panel);
  write("layered", "packages/layered/src/ui/Panel.tsx", panel);
  write("featured", "packages/featured/src/features/orders/application/off-scope.tsx", panel);
  const first = run();
  expect(first.diagnostics).toEqual(expect.arrayContaining([
    expect.objectContaining({ ruleId: "REACT-043", location: { file: "packages/flat/browser" } }),
    expect.objectContaining({ ruleId: "STRUCTURE-015", location: { file: "packages/featured/src/features/orders/ui" } }),
  ]));
  expect(first.execution.find(({ ruleId, owner }) => ruleId === "REACT-043" && typeof owner === "object" && owner?.kind === "package" && owner.packageId === "layered"))
    .toMatchObject({ evidence: { assessment: { outcome: "satisfied" } } });

  write("flat", "packages/flat/widgets/Panel.tsx", panel);
  write("featured", "packages/featured/src/features/orders/ui/Panel.tsx", panel);
  const module = model.applications[0].units[0].path;
  write("api", `${module}/application/state/workflows/orders.ts`, 'import { createMachine } from "xstate"; export const orders = createMachine({ initial: "idle", states: { idle: {} } });');
  write("api", `${module}/composition/workflow-state/orders.ts`, 'import { createActor } from "xstate"; import { orders } from "../../application/state/workflows/orders.js"; export const actor = createActor(orders).start();');
  const finished = run();
  expect(finished.diagnostics).toEqual([]);
  expect(finished.unknown).toEqual([]);
  expect(finished.execution.filter(({ ruleId }) => ruleId === "STATE-020" || ruleId === "STATE-021")).toMatchObject([
    { ruleId: "STATE-020", owner: { applicationId: "api", unitId: "orders" }, evidence: { assessment: { outcome: "satisfied" } } },
    { ruleId: "STATE-021", owner: { applicationId: "api", unitId: "orders" }, evidence: { assessment: { outcome: "satisfied" } } },
  ]);
});
