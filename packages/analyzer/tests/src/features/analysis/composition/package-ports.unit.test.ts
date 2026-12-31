import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runWorkspacePackagePorts } from "#src/features/analysis/composition/workspace-package-ports.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import type { PortAdapterGraph } from "#src/features/architecture/domain/import-boundaries.types.js";
import { resolveRepositoryConfig } from "#src/features/configuration/domain/resolve-config.js";
import { authorRepositoryConfiguration, getRepositoryDesignGraphs, inspectRepositoryModelPath, renderPackageBlueprint } from "@monoatlas/analyzer/architecture";

import { repositoryModelConfig } from "../../../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type PackagePortsInput = Parameters<typeof runWorkspacePackagePorts>[0];
type InventoryFile = PackagePortsInput["inventory"]["files"][number];
type FixtureOptions = {
  edges?: readonly (readonly [string, string])[];
  selected?: boolean;
  scope?: PackagePortsInput["scope"];
};

type PackageInspection = ReturnType<typeof inspectRepositoryModelPath>;

function packageOptions(inspection: PackageInspection) {
  const options = inspection.options;
  if (!options || !("options" in options)) throw new Error("Expected package architecture options.");
  return options;
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const base = "packages/domain";
const filename = (file: string) => `${base}/${file}`;
const layers = { domain: "core", application: "use", infrastructure: "infra", composition: "wire", ui: "view" } as const;

function fixture(layout: "flat" | "directional" = "directional") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-ports-"));
  roots.push(root);
  const input = repositoryModelConfig({ apps: [], servers: [], unmanaged: [] });
  const policy = input.packages.domain.policy;
  Object.assign(policy, { layers, layout: "layered", portsAndAdapters: true, portsAndAdaptersLayout: layout,
    sourceEntrypoints: ["entry.ts"] });
  const files = new Map<string, InventoryFile>();
  const write = (file: string, source: string, extras: Partial<Omit<InventoryFile, "path" | "workspaceId">> = {}) => {
    const target = filename(file);
    fs.mkdirSync(path.dirname(path.join(root, target)), { recursive: true });
    fs.writeFileSync(path.join(root, target), source);
    files.set(target, { path: target, workspaceId: "domain", ...extras });
  };
  const run = ({ edges = [], selected = true, scope = resolveWorkspaceAnalysisScope() }: FixtureOptions = {}) => {
    const config = resolveRepositoryConfig(input, root);
    const model = config.model;
    const output = runWorkspacePackagePorts({ root, config: { model, tooling: config.tooling }, projects: [], selected, scope,
      inventory: { files: [...files.values()], nodes: model.packages.map((pkg) => ({ id: pkg.workspaceId, root: pkg.root, managed: true, owner: pkg.owner })), issues: [], excluded: [] },
      graph: { nodes: [], edges: edges.map(([from, to]) => ({ path: filename(from), sourceTarget: filename(to), status: "resolved", toWorkspaceId: "domain" })), errors: [], prerequisites: [], unknown: [] },
    });
    return { ...output, graph: output.graph as PortAdapterGraph };
  };
  return { input, write, run };
}

describe("package-owned ports and adapters", () => {
  it("resolves identical filenames and controls independently across package features", () => {
    const { input, write, run } = fixture();
    const features = {
      orders: { portsAndAdapters: true, portsAndAdaptersLayout: "directional" },
      payments: { portsAndAdapters: true, portsAndAdaptersLayout: "flat" },
      pricing: { portsAndAdapters: false, portsAndAdaptersLayout: null },
    } as const;
    const generated = renderPackageBlueprint({ name: "@shop/domain", blueprint: "pure", distribution: "publishable", examples: true,
      policy: { enabled: true, layout: "layered", features } });
    Object.assign(input.packages.domain, { policy: generated.policy });
    const authored = authorRepositoryConfiguration(input);
    expect(getRepositoryDesignGraphs(input).ports.packageGraphs.map(({ feature }) => feature)).toEqual(["orders", "payments"]);
    for (const file of generated.files) write(file.path, file.contents);
    const orders = "src/features/orders/application/ports/out/store.ts";
    const payments = "src/features/payments/application/ports/store.ts";
    const pricing = "src/features/pricing/application/ports/store.ts";
    for (const file of [orders, payments, pricing]) write(file, "export {};");
    const inspect = (file: string) => inspectRepositoryModelPath(authored, filename(file));
    expect(packageOptions(inspect(orders)).options.scope).toEqual({ kind: "package", packageId: "domain", feature: "orders" });
    expect(inspect(payments).package!.portsAndAdaptersLayout).toBe("flat");
    expect(inspect(pricing).package!.portsAndAdapters).toBe(false);
    const ids = [orders, payments].map((file) => inspect(file).ruleApplications.find(({ ruleId }) => ruleId === "STRUCTURE-009")!.id);
    expect(new Set(ids).size).toBe(2);
    const result = run();
    expect(result.errors).toEqual([]);
    expect(result.diagnostics.map(({ ruleId, location }) => [ruleId, location?.file])).toEqual([
      ["STRUCTURE-009", filename(orders)], ["STRUCTURE-009", filename(payments)],
    ]);
    expect(result.execution.filter(({ ruleId }) => ruleId === "STRUCTURE-009").map(({ ruleApplicationId }) => ruleApplicationId)).toEqual(ids);
    expect(result.graph.boundaries.some(({ path }) => path.includes("{feature}"))).toBe(false);
    input.tooling.rules["STRUCTURE-009"] = { enabled: true, severity: null, options: {}, exceptions: [filename(orders)] };
    const foreign = "src/features/payments/composition/greeting-service.ts";
    const target = "src/features/orders/infrastructure/adapters/out/greeting-adapter.ts";
    expect(run({ edges: [[foreign, target]] }).diagnostics.map(({ ruleId, location }) => [ruleId, location?.file])).toEqual([
      ["BOUNDARY-042", filename(foreign)], ["STRUCTURE-009", filename(payments)],
    ]);
  });

  it("recognizes JavaScript ports and JSDoc property implementations with a production invocation", () => {
    const { write, run } = fixture("flat");
    write("use/ports/store-port.js", "/** @typedef {object} StorePort\n * @property {function(): void} save\n */\nexport {};\n");
    write("infra/adapters/store-adapter.js", '/** @type {import("../../use/ports/store-port.js").StorePort} */\nexport const store = { save() {} };');
    write("use/save.js", "/** @param {import(\"./ports/store-port.js\").StorePort} store */\nexport function save(store) { store.save(); }");
    const result = run();
    expect(result.errors).toEqual([]);
    expect(result.diagnostics).toEqual([]);
    expect(result.graph.unknown).toEqual([]);
    expect(result.graph.adapterPoints).toMatchObject([{ name: "store", status: "declared" }]);
  });

  it("reports missing evidence and excludes excepted files from observed coverage", () => {
    const { input, write, run } = fixture("flat");
    const empty = run();
    expect(empty.unknown).toEqual(expect.arrayContaining([expect.objectContaining({ reason: "no-owned-package-source-files" })]));
    expect(empty.execution.some(({ ruleId, status, scope }) => ruleId === "API-027" && status === "completed" && scope.coverage === "unknown")).toBe(true);
    write("use/ports/one.ts", "export {};");
    write("use/ports/two.ts", "export {};");
    input.tooling.rules["STRUCTURE-009"] = { enabled: true, severity: null, options: {}, exceptions: [filename("use/ports/one.ts")] };
    const report = run();
    expect(report.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({ ruleId: "STRUCTURE-009", location: { file: filename("use/ports/two.ts") } }),
    ]));
    expect(report.execution.find(({ ruleId }) => ruleId === "STRUCTURE-009")).toMatchObject({
      status: "completed", scope: { paths: [filename("use/ports/two.ts")], coverage: "observed" },
    });
  });

  it.each(["flat", "directional"] as const)("accepts generated %s package examples through package boundary checks", (layout) => {
    const { input, write, run } = fixture(layout);
    const policy = { enabled: true, layout: "layered", portsAndAdapters: true, portsAndAdaptersLayout: layout,
      layers: { domain: "src/domain", application: "src/application", infrastructure: "src/infrastructure", composition: "src/composition", ui: "src/ui" } } as const;
    const generated = renderPackageBlueprint({ name: "@shop/domain", blueprint: "node", distribution: "publishable", examples: true, policy });
    Object.assign(input.packages.domain, { policy: generated.policy, contract: generated.contract, capabilities: generated.capabilities });
    for (const entry of generated.files) write(entry.path, entry.contents);
    const direction = layout === "directional" ? "out/" : "";
    const port = `src/application/ports/${direction}greeting-port.types.ts`;
    const useCase = "src/application/use-cases/greeting-service.ts";
    const adapter = `src/infrastructure/adapters/${direction}greeting-adapter.ts`;
    const composition = "src/composition/greeting-service.ts";
    const index = "src/index.ts";
    const report = run({ edges: [[useCase, port], [adapter, port], [composition, useCase], [composition, adapter], [index, composition]] });
    expect(report.errors).toEqual([]);
    expect(report.diagnostics).toEqual([]);
    expect(report.graph.relations.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["declaration", "use", "implementation", "composition"]));
  });

  it("uses the same custom role paths and identities for options, inspection and execution", () => {
    const { input, write, run } = fixture();
    const port = "use/ports/out/store-port.ts";
    const adapter = "infra/adapters/out/store-adapter.ts";
    write(port, "export interface StorePort { save(): void }");
    write(adapter, 'import type { StorePort } from "../../../use/ports/out/store-port.js"; export const store: StorePort = { save() {} };');
    write("use/save.ts", 'import type { StorePort } from "./ports/out/store-port.js"; export function save(store: StorePort) { store.save(); }');
    write("wire/save.ts", 'import { save } from "../use/save.js"; import { store } from "../infra/adapters/out/store-adapter.js"; export function run() { save(store); }');
    input.tooling.rules["BOUNDARY-063"] = { enabled: true, severity: null, options: { entries: [{ file: filename("wire/save.ts"), export: "run" }] }, exceptions: [] };
    const inspection = inspectRepositoryModelPath(input, filename(adapter));
    const application = inspection.ruleApplications.find(({ ruleId }) => ruleId === "API-006")!;
    expect(application.repositoryOwner).toMatchObject({ kind: "package", packageId: "domain" });
    expect(inspection.portsAndAdapters!.status).toBe("not-run");
    expect(packageOptions(inspection).options.scope).toEqual({ kind: "package", packageId: "domain" });
    expect(packageOptions(inspection).decisions[1].current.value).toBe("directional");
    expect(getRepositoryDesignGraphs(input).ports.packageGraphs[0].graph).toEqual(inspection.portsAndAdapters);
    const report = run({ edges: [[adapter, port], ["wire/save.ts", adapter]] });
    expect(report.errors).toEqual([]);
    expect(report.diagnostics).toEqual([]);
    expect(report.execution).toContainEqual(expect.objectContaining({ ruleApplicationId: application.id, status: "completed" }));
    expect(report.graph.bindings).toContainEqual(expect.objectContaining({ status: "bound", repositoryOwner: application.repositoryOwner }));
    expect(report.graph.boundaries).toEqual(inspection.portsAndAdapters!.boundaries);
    expect(report.graph.relations.map(({ kind }) => kind)).toEqual(expect.arrayContaining(["declaration", "use", "implementation", "composition"]));
    write("wire/save.ts", 'import { save } from "../use/save.js"; export function run() { save(); }');
    expect(run().diagnostics.map(({ ruleId }) => ruleId)).toContain("BOUNDARY-063");
  });

  it("binds a generic port directly but leaves arbitrary type wrappers unknown", () => {
    const { write, run } = fixture();
    write("use/ports/in/run-port.ts", "export type RunPort<T, R> = (input: T) => Promise<R>;");
    write("infra/adapters/in/worker-adapter.ts", `
      import type { RunPort } from "../../../use/ports/in/run-port.js";
      type Wrapper<T> = { value: T };
      export function listen<T extends object>(run: RunPort<T, unknown>): void {}
      export function wrapped(run: Wrapper<RunPort<string, unknown>>): void {}
    `);
    const { graph } = run();
    expect(graph.adapterPoints.find(point => point.name === "listen")).toMatchObject({
      status: "declared", direction: "in", ports: [expect.stringContaining("#RunPort")],
    });
    expect(graph.adapterPoints.find(point => point.name === "wrapped")).toMatchObject({
      status: "unknown", reason: "unsupported-adapter-type-wrapper",
    });
  });

  it("checks directional operations, adapter declarations and public entry signatures", () => {
    const { write, run } = fixture();
    write("use/ports/in/create-port.ts", "export interface CreatePort { create(): void }");
    write("use/ports/out/store-port.ts", "export interface StorePort { save(): void }");
    write("use/save.ts", 'import type { StorePort } from "./ports/out/store-port.js"; export function save(store: StorePort) { store.save(); }');
    write("entry.ts", 'export { save } from "./use/save.js";');
    write("infra/adapters/in/handler-adapter.ts", "export function handle() {}");
    write("infra/adapters/out/store-adapter.ts", "export const store = { save() {} };");
    const report = run();
    expect(report.errors).toEqual([]);
    expect(report.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual(["API-006", "API-010", "API-011", "API-012"]);
    write("use/create.ts", 'import type { CreatePort } from "./ports/in/create-port.js"; export const create: CreatePort = { create() {} };');
    write("infra/adapters/in/handler-adapter.ts", 'import type { CreatePort } from "../../../use/ports/in/create-port.js"; export function handle(ops: CreatePort) { ops.create(); }');
    write("infra/adapters/out/store-adapter.ts", 'import type { StorePort } from "../../../use/ports/out/store-port.js"; export const store: StorePort = { save() {} };');
    write("entry.ts", 'export { create } from "./use/create.js";');
    expect(run().diagnostics).toEqual([]);
  });

  it("enforces each direction, private adapters, placement and filenames on production files", () => {
    const { write, run } = fixture();
    const portsIn = "use/ports/in/in-port.ts";
    const portsOut = "use/ports/out/out-port.ts";
    const adaptersIn = "infra/adapters/in/in-adapter.ts";
    const adaptersOut = "infra/adapters/out/out-adapter.ts";
    const edges: [string, string][] = [[portsIn, portsOut], [portsOut, "use/save.ts"], [portsIn, "use/save.ts"],
      [adaptersIn, adaptersOut], [adaptersIn, portsOut], ["view/view.ts", adaptersIn],
      ["infra/storage/sql.ts", "use/save.ts"]];
    for (const file of [...new Set(edges.flat()), "use/ports/foo.ts", "infra/adapters/foo.js"]) write(file, "export {};");
    write("use/ports/ignored.test.ts", "export {};", { testOnly: true });
    const report = run({ edges });
    expect(report.errors).toEqual([]);
    expect(report.diagnostics.map(({ ruleId }) => ruleId).sort()).toEqual([
      "API-027",
      "BOUNDARY-039", "BOUNDARY-040", "BOUNDARY-041", "BOUNDARY-042", "BOUNDARY-059", "BOUNDARY-060", "BOUNDARY-061", "BOUNDARY-062",
      "STRUCTURE-008", "STRUCTURE-008", "STRUCTURE-009", "STRUCTURE-010",
    ]);
  });

  it("respects scope, exception, severity, command selection and inactive directional rules", () => {
    const { input, write, run } = fixture("flat");
    const file = "infra/adapters/bad-adapter.js";
    write(file, "export function bad() {}");
    const control: { enabled: boolean; severity: "warning" | null; exceptions: string[]; options: Record<string, unknown> } = { enabled: true, severity: "warning", exceptions: [], options: {} };
    input.tooling.rules["API-006"] = control;
    expect(run().diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ ruleId: "API-006", severity: "warning" })]));
    expect(run().execution.some(({ ruleId }) => ruleId === "API-010")).toBe(false);
    expect(run({ selected: false }).execution.every(({ status }) => status === "not-selected")).toBe(true);
    const fullScope = resolveWorkspaceAnalysisScope();
    expect(run({ scope: { ...fullScope, full: false, selectedWorkspaceIds: ["contracts"] } }).execution).toEqual([]);
    control.exceptions = [filename(file)];
    expect(run().diagnostics.map(({ ruleId }) => ruleId)).toEqual(["API-027"]);
    expect(run().execution.find(({ ruleId }) => ruleId === "API-006")!.status).toBe("excepted");
    control.enabled = false;
    expect(run().execution.find(({ ruleId }) => ruleId === "API-006")!.status).toBe("disabled");
    input.packages.domain.policy.portsAndAdapters = false;
    input.packages.domain.policy.portsAndAdaptersLayout = null;
    expect(run().execution).toEqual([]);
  });
});
