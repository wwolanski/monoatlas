/*
 * @scenario-id monoatlas-analyzer-repository-cs2-port-regressions
 * @targets package:analyzer
 * @scenario observes ports and unresolved composition calls through a TypeScript alias distinct from tooling.alias
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: observes ports and unresolved composition calls through a TypeScript alias distinct from tooling.alias
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { collectPortAdapterFacts } from "#src/features/repository/composition/operations/typescript.js";

const roots: string[] = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-cs2-port-regressions-"));
  roots.push(root);
  return root;
}

function write(root: string, relative: string, source: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
}

function featureNodes(name: string, base = `src/features/${name}`) {
  return [
    { nodeId: "feature.application", owner: name, path: `${base}/application`, role: "application", kind: "directory" },
    { nodeId: "feature.ports-dir", owner: name, path: `${base}/application/ports`, role: "application", kind: "directory" },
    { nodeId: "feature.infrastructure", owner: name, path: `${base}/infrastructure`, role: "infrastructure", kind: "directory" },
    { nodeId: "feature.adapters-dir", owner: name, path: `${base}/infrastructure/adapters`, role: "infrastructure", kind: "directory" },
    { nodeId: "feature.composition", owner: name, path: `${base}/composition`, role: "composition", kind: "directory" },
    { nodeId: "feature.ui", owner: name, path: `${base}/ui`, role: "ui", kind: "directory" },
  ];
}

function settings(root: string) {
  return { root, alias: "@", paths: { source: "src", features: "src/features" } };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("cs2 ports-and-adapters regressions", () => {
  it("observes ports and unresolved composition calls through a TypeScript alias distinct from tooling.alias", () => {
    const root = repository();
    write(root, "tsconfig.json", JSON.stringify({ compilerOptions: {
      baseUrl: ".", paths: { "@admin-panel/*": ["./*"] },
    } }));
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`,
      "export interface OrderPort { load(): string }\n");
    const application = write(root, `${base}/application/service.ts`, `
      import type { OrderPort } from "@admin-panel/${base}/application/ports/order-port.js";
      export function loadOrder(port: OrderPort) { return port.load(); }
    `);
    const composition = write(root, `${base}/composition/register.ts`, `
      import { missingFactory } from "@admin-panel/${base}/infrastructure/adapters/missing.js";
      export function register() { return missingFactory(); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root),
      references: [{ nodes: featureNodes("orders") }], files: [port, application, composition] });

    expect(graph.relations.some((relation) => relation.kind === "use" && relation.target.endsWith("#OrderPort"))).toBe(true);
    expect(graph.unknown.filter((entry) => entry.reason === "unresolved-application-port-use")).toEqual([]);
    expect(graph.unknown).toContainEqual(expect.objectContaining({ reason: "unresolved-composition-call",
      reasonDetail: "unresolved-or-ambiguous-module" }));
  });

  it("keeps scoped packages external while retaining exact and slash alias boundaries", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderPort { load(): string }
    `);
    const application = write(root, `${base}/application/service.ts`, `
      import type { ExternalModel } from "@lineup/library-domain";
      import type { MissingPort } from "@/features/orders/application/ports/missing.js";
      export function acceptsExternal(value: ExternalModel): void {}
      export function acceptsMissing(value: MissingPort): void {}
    `);
    const composition = write(root, `${base}/composition/register.ts`, `
      import { createExternalThing } from "@lineup/library-domain";
      export function registerExternal() { return createExternalThing(); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [port, application, composition],
    });

    expect(graph.unknown.some((entry) => entry.reasonDetail === "external-module")).toBe(false);
    expect(graph.unknown.some((entry) => entry.reasonDetail === "unresolved-local-module" ||
      entry.reasonDetail === "unresolved-or-ambiguous-module")).toBe(true);
    expect(graph.unknown.some((entry) => entry.reason === "unresolved-composition-call")).toBe(false);
  });

  it("recognizes ReadonlyMap, Uint8Array, and in-scope generic parameters without hiding missing types", () => {
    const root = repository();
    const base = "src/features/library";
    const port = write(root, `${base}/application/ports/store-port.ts`, `
      export interface StorePort { read(): string }
    `);
    const application = write(root, `${base}/application/service.ts`, `
      import type { StorePort } from "./ports/store-port.js";
      export function consume<T>(
        store: StorePort,
        values: ReadonlyMap<string, Uint8Array>,
        events: AsyncIterable<string>,
        selected: ReadonlySet<string>,
        bytes: Uint8Array,
        transform: (value: T) => T,
        value: T,
      ): T {
        return transform(value);
      }
      export function consumeConstrained<T extends StorePort>(value: T): void {}
      export function consumeUnconstrained<T>(value: T): void {}
      export function consumeMissingConstraint<T extends MissingConstraint>(value: T): void {}
      export function consumeNestedBuiltin(values: ReadonlyMap<string, StorePort>): void {}
      type RecordByKind = { [Kind in "stored" | "draft"]: { kind: Kind } };
      export function consumeMapped(record: RecordByKind["draft"]): void {}
      export function unresolved(value: MissingPort): void {}
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("library") }],
      files: [port, application],
    });

    const applicationUnknown = graph.unknown.filter((entry) => entry.reason === "unresolved-application-port-use");
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:ReadonlyMap")).toBe(false);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:AsyncIterable")).toBe(false);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:ReadonlySet")).toBe(false);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:Uint8Array")).toBe(false);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:T")).toBe(false);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:MissingPort")).toBe(true);
    expect(applicationUnknown.some((entry) => entry.reasonDetail === "unresolved-type:MissingConstraint")).toBe(true);
    expect(applicationUnknown).toHaveLength(2);
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "use",
      source: expect.stringContaining("#consumeConstrained"),
      target: expect.stringContaining("#StorePort"),
      provenance: "typed-application-parameter",
    }));
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "use",
      source: expect.stringContaining("#consumeNestedBuiltin"),
      target: expect.stringContaining("#StorePort"),
      provenance: "typed-application-parameter",
    }));
  });

  it("distinguishes plain adapter results from unknown wrappers and promised ports", () => {
    const root = repository();
    const base = "src/features/capture";
    const port = write(root, `${base}/application/ports/probe-port.ts`, "export interface Probe { check(): boolean }");
    const file = write(root, `${base}/infrastructure/adapters/probe-adapter.ts`, `
      import type { Probe } from "../../application/ports/probe-port.js";
      export async function readProbe(): Promise<boolean> { return true; }
      export async function release(): Promise<void> {}
      export function name(): string { return "name"; }
      export function uncertain(): Promise<unknown> { throw new Error(); }
      export function wrapped(): Partial<Probe> { throw new Error(); }
      export function create(): Promise<Probe> { throw new Error(); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root),
      references: [{ nodes: featureNodes("capture") }], files: [port, file] });
    const point = (name: string) => graph.adapterPoints.find((entry) => entry.name === name);
    for (const name of ["readProbe", "release", "name"]) expect(point(name)).toMatchObject({ status: "invalid", ports: [] });
    for (const name of ["uncertain", "wrapped"]) expect(point(name)).toMatchObject({ status: "unknown" });
    expect(point("create")).toMatchObject({ status: "declared" });
  });

  it("recognizes an own operation-bearing intersection port without widening unsupported declarations", () => {
    const root = repository();
    const capture = "src/features/capture";
    const other = "src/features/other";
    const ports = write(root, `${capture}/application/ports/capture-port.types.ts`, `
      import type { CaptureBridge, CaptureSourceSelection } from "@lineup/desktop-contracts";
      type CaptureState = { shortcuts: { enabled: boolean } };
      export type CaptureHostPort = CaptureBridge & {
        shortcuts(): Promise<CaptureState["shortcuts"]>;
        getSavedSource?(): Promise<CaptureSourceSelection | null>;
        subscribeSettings?(listener: (settings: { source: CaptureSourceSelection | null }) => void): () => void;
      };
      export type DataIntersection = CaptureBridge & { name: string };
      export type UnionContract = { load(): void } | { save(): void };
      export type GenericIntersection<T> = T & { load(): void };
    `);
    const foreignPort = write(root, `${other}/application/ports/foreign-port.ts`, `
      export interface ForeignPort { persist(): void }
    `);
    const adapters = write(root, `${capture}/infrastructure/adapters/host-adapters.ts`, `
      import type { CaptureHostPort, DataIntersection, GenericIntersection, UnionContract } from "../../application/ports/capture-port.types.js";
      import type { CaptureBridge } from "@lineup/desktop-contracts";
      import type { ForeignPort } from "../../../other/application/ports/foreign-port.js";
      export function createCaptureHostAdapter(bridge: CaptureBridge): CaptureHostPort { return bridge as CaptureHostPort; }
      export function createDataAdapter(): DataIntersection { return {} as DataIntersection; }
      export function createUnionAdapter(): UnionContract { throw new Error(); }
      export function createGenericAdapter(): GenericIntersection<CaptureBridge> { throw new Error(); }
      export function createForeignAdapter(): ForeignPort { throw new Error(); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: [...featureNodes("capture"), ...featureNodes("other")] }],
      files: [ports, foreignPort, adapters],
    });
    const point = (name: string) => graph.adapterPoints.find((entry) => entry.name === name);

    expect(point("createCaptureHostAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#CaptureHostPort")] });
    expect(point("createDataAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(point("createUnionAdapter")).toMatchObject({ status: "unknown", reason: "unsupported-adapter-type-wrapper" });
    expect(point("createGenericAdapter")).toMatchObject({ status: "unknown", reason: "unsupported-adapter-type-wrapper" });
    expect(point("createForeignAdapter")).toMatchObject({ status: "invalid", reason: "The declared port belongs to another feature." });
    expect(graph.relations.some((relation) => relation.kind === "declaration" && relation.target.endsWith("#DataIntersection"))).toBe(false);
    expect(graph.relations.some((relation) => relation.kind === "declaration" && relation.target.endsWith("#UnionContract"))).toBe(false);
    expect(graph.relations.some((relation) => relation.kind === "declaration" && relation.target.endsWith("#GenericIntersection"))).toBe(false);
  });

  it("recognizes local indexed-access operations and plain port aliases while preserving unresolved shapes", () => {
    const root = repository();
    const feature = "src/features/admin";
    const ports = write(root, `${feature}/application/ports/admin-port.ts`, `
      export interface ServerAdminPort { getConfig(): Promise<string> }
      export type AdminOperationsAlias = ServerAdminPort;
      export interface IndexedAdminPort { getConfig: AdminOperationsAlias["getConfig"] }
      export type PlainAdminAlias = IndexedAdminPort;
      export interface UnresolvedAdminPort { getConfig: MissingOperations["getConfig"] }
      export type CallableAdminOperation = () => Promise<string>;
      export interface ArbitraryFunctionIndexPort { getConfig: CallableAdminOperation["missing"] }
      export type CyclicOperations = CyclicOperations;
      export interface CyclicIndexedAdminPort { getConfig: CyclicOperations["getConfig"] }
      export interface CallableObjectAdminPort { getConfig: { (): Promise<string> } }
      export interface NestedCallableFieldData { getConfig: { handler(): Promise<string> } }
      export interface ComputedStringOperations { ["getConfig"](): Promise<string> }
      export interface ComputedStringAdminPort { getConfig: ComputedStringOperations["getConfig"] }
      export interface NumericLiteralOperations { 0: () => Promise<string> }
      export interface NumericLiteralAdminPort { getConfig: NumericLiteralOperations["0"] }
      declare const symbolicOperation: unique symbol;
      export interface SymbolicComputedOperations { [symbolicOperation]: () => Promise<string>; getConfig: () => Promise<string> }
      export interface SymbolicComputedAdminPort { getConfig: SymbolicComputedOperations["getConfig"] }
      export interface StringDataOperations { getConfig: string }
      export interface StringDataAdminPort { getConfig: StringDataOperations["getConfig"] }
      export interface UnionDataOperations { getConfig: "draft" | "published" }
      export interface UnionDataAdminPort { getConfig: UnionDataOperations["getConfig"] }
      export interface MixedDataOperations { getConfig: string | (() => string) }
      export interface MixedDataAdminPort { getConfig: MixedDataOperations["getConfig"] }
      export interface StringIndexedOperations { [name: string]: () => Promise<string> }
      export interface StringIndexedAdminPort { getConfig: StringIndexedOperations["getConfig"] }
      export interface StringIndexedData { [name: string]: { handler(): Promise<string> } }
      export interface StringIndexedDataPort { getConfig: StringIndexedData["getConfig"] }
      export interface NumericIndexedOperations { [index: number]: () => Promise<string> }
      export interface NumericIndexedAdminPort { getConfig: NumericIndexedOperations["0"] }
      export interface GenericIndexedOperations<T> { [name: string]: T }
      export interface GenericIndexedAdminPort { getConfig: GenericIndexedOperations<() => Promise<string>>["getConfig"] }
      export interface TemplateIndexedOperations { [name: \`operation-\${string}\`]: () => Promise<string> }
      export type TemplateOperationName = \`operation-\${string}\`;
      export interface TemplateIndexedAdminPort { getConfig: TemplateIndexedOperations[TemplateOperationName] }
      export type ConfigOperation = ServerAdminPort["getConfig"];
      export interface DataOnly { label: string }
    `);
    const reexports = write(root, `${feature}/application/ports/index.ts`, `
      export type { PlainAdminAlias as ReexportedAdminPort } from "./admin-port.js";
    `);
    const adapters = write(root, `${feature}/infrastructure/adapters/admin-adapters.ts`, `
      import type { IndexedAdminPort, PlainAdminAlias, UnresolvedAdminPort, ConfigOperation, DataOnly } from "../../application/ports/admin-port.js";
      import type { ArbitraryFunctionIndexPort, CyclicIndexedAdminPort, CallableObjectAdminPort, NestedCallableFieldData } from "../../application/ports/admin-port.js";
      import type { StringIndexedAdminPort, StringIndexedDataPort, NumericIndexedAdminPort, GenericIndexedAdminPort, TemplateIndexedAdminPort } from "../../application/ports/admin-port.js";
      import type { ComputedStringAdminPort, NumericLiteralAdminPort, SymbolicComputedAdminPort, StringDataAdminPort } from "../../application/ports/admin-port.js";
      import type { UnionDataAdminPort, MixedDataAdminPort } from "../../application/ports/admin-port.js";
      import type { ReexportedAdminPort } from "../../application/ports/index.js";
      export function createIndexedAdapter(): IndexedAdminPort { throw new Error(); }
      export function createAliasAdapter(): PlainAdminAlias { throw new Error(); }
      export function createReexportedAliasAdapter(): ReexportedAdminPort { throw new Error(); }
      export function createUnresolvedAdapter(): UnresolvedAdminPort { throw new Error(); }
      export function createArbitraryFunctionIndexAdapter(): ArbitraryFunctionIndexPort { throw new Error(); }
      export function createCyclicIndexedAdapter(): CyclicIndexedAdminPort { throw new Error(); }
      export function createCallableObjectAdapter(): CallableObjectAdminPort { throw new Error(); }
      export function createNestedCallableFieldAdapter(): NestedCallableFieldData { throw new Error(); }
      export function createStringIndexedAdapter(): StringIndexedAdminPort { throw new Error(); }
      export function createStringIndexedDataAdapter(): StringIndexedDataPort { throw new Error(); }
      export function createNumericIndexedAdapter(): NumericIndexedAdminPort { throw new Error(); }
      export function createGenericIndexedAdapter(): GenericIndexedAdminPort { throw new Error(); }
      export function createTemplateIndexedAdapter(): TemplateIndexedAdminPort { throw new Error(); }
      export function createComputedStringAdapter(): ComputedStringAdminPort { throw new Error(); }
      export function createNumericLiteralAdapter(): NumericLiteralAdminPort { throw new Error(); }
      export function createSymbolicComputedAdapter(): SymbolicComputedAdminPort { throw new Error(); }
      export function createStringDataAdapter(): StringDataAdminPort { throw new Error(); }
      export function createUnionDataAdapter(): UnionDataAdminPort { throw new Error(); }
      export function createMixedDataAdapter(): MixedDataAdminPort { throw new Error(); }
      export function createIndexedReturnAdapter(): ConfigOperation { throw new Error(); }
      export function createDataAdapter(): DataOnly { throw new Error(); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("admin") }],
      files: [ports, reexports, adapters],
    });
    const point = (name: string) => graph.adapterPoints.find((entry) => entry.name === name);

    expect(point("createIndexedAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#IndexedAdminPort")] });
    expect(point("createAliasAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#IndexedAdminPort")] });
    expect(point("createReexportedAliasAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#IndexedAdminPort")] });
    expect(point("createUnresolvedAdapter")).toMatchObject({ status: "unknown", reason: "unresolved-indexed-port-operation" });
    expect(point("createArbitraryFunctionIndexAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createCyclicIndexedAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createCallableObjectAdapter")).toMatchObject({ status: "declared" });
    expect(point("createNestedCallableFieldAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(point("createStringIndexedAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#StringIndexedAdminPort")] });
    expect(point("createStringIndexedDataAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(point("createNumericIndexedAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createGenericIndexedAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#GenericIndexedAdminPort")] });
    expect(point("createTemplateIndexedAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createComputedStringAdapter")).toMatchObject({ status: "declared", ports: [expect.stringContaining("#ComputedStringAdminPort")] });
    expect(point("createNumericLiteralAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createSymbolicComputedAdapter")).toMatchObject({ status: "unknown" });
    expect(point("createStringDataAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(point("createUnionDataAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(point("createMixedDataAdapter")).toMatchObject({ status: "unknown", reason: "unresolved-indexed-port-operation" });
    expect(point("createIndexedReturnAdapter")).toMatchObject({ status: "unknown", reason: "unsupported-adapter-type-wrapper" });
    expect(point("createDataAdapter")).toMatchObject({ status: "invalid", ports: [] });
    expect(graph.relations.some((relation) => relation.kind === "declaration" && relation.target.endsWith("#ReexportedAdminPort"))).toBe(false);
  });

  it("binds static typed dependency fields, distinguishes incompatible ports and preserves dynamic cases as unknown", () => {
    const root = repository();
    const base = "src/features/library";
    const port = write(root, `${base}/application/ports/library-ports.ts`, `
      export interface StorePort { read(): string }
      export interface BundlePort { readBundle(id: string): Uint8Array }
    `);
    const application = write(root, `${base}/application/service.ts`, `
      import type { BundlePort, StorePort } from "./ports/library-ports.js";
      export function createLibraryService(dependencies: {
        store: StorePort;
        bundles: BundlePort;
        name: string;
      }) { return dependencies; }
      export function createStoreService(store: StorePort) { return store; }
      export function createDynamicService(dependencies: { store: StorePort }) { return dependencies; }
      export function createSpreadService(dependencies: { store: StorePort }) { return dependencies; }
      export function createWrongStoreService(dependencies: { store: StorePort }) { return dependencies; }
    `);
    const adapters = write(root, `${base}/infrastructure/library-adapters.ts`, `
      import type { BundlePort, StorePort } from "../application/ports/library-ports.js";
      export function createStoreAdapter(): StorePort { return { read: () => "store" }; }
      export async function createAsyncStoreAdapter(): Promise<StorePort> { return { read: () => "store" }; }
      export function createBundleAdapter(): BundlePort { return { readBundle: () => new Uint8Array() }; }
      export function createWrongAdapter(): BundlePort { return { readBundle: () => new Uint8Array() }; }
    `);
    const composition = write(root, `${base}/composition/library.ts`, `
      import {
        createDynamicService,
        createLibraryService,
        createSpreadService,
        createStoreService,
        createWrongStoreService,
      } from "../application/service.js";
      import { createAsyncStoreAdapter, createBundleAdapter, createStoreAdapter, createWrongAdapter } from "../infrastructure/library-adapters.js";
      import type { StorePort } from "../application/ports/library-ports.js";
      type RuntimeOptions = { store?: StorePort };

      export function registerLibrary(withExtra: boolean, extras: object) {
        const store = createStoreAdapter();
        const bundles = createBundleAdapter();
        return createLibraryService({ ...extras, store, bundles, name: "library", ...(withExtra ? { extra: true } : {}) });
      }
      export function registerSpread(extras: { store?: StorePort }) {
        return createSpreadService({ store: createStoreAdapter(), ...extras });
      }
      export function registerDirectControl() {
        return createStoreService(createStoreAdapter());
      }
      export async function registerAwaited() {
        const store = await createAsyncStoreAdapter();
        return createStoreService(store);
      }
      export function registerForwarded(options: { store: StorePort }) {
        return createStoreService(options.store);
      }
      export function registerOptionalForwarded(options: { store?: StorePort }) {
        return createStoreService(options.store);
      }
      export function registerOptionalFallback(options: { store?: StorePort }) {
        return createStoreService(options.store ?? createStoreAdapter());
      }
      export function registerOptionalFallbackThroughLocal(options: { store?: StorePort }) {
        const store = options.store ?? createStoreAdapter();
        return createStoreService(store);
      }
      export function registerOptionalFallbackThroughAlias(options: RuntimeOptions) {
        const store = options.store ?? createStoreAdapter();
        return createStoreService(store);
      }
      export function registerDynamic(dependencies: { store: import("../application/ports/library-ports.js").StorePort }) {
        return createDynamicService(dependencies);
      }
      export function registerWrongStore() {
        return createWrongStoreService({ store: createWrongAdapter() });
      }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("library") }],
      files: [port, application, adapters, composition],
    });

    const implementation = (name: string) => graph.relations.find((relation) => relation.kind === "implementation" &&
      relation.provenance === "explicit-infrastructure-port-type" && relation.source.endsWith(`#${name}`));
    const storeAdapter = implementation("createStoreAdapter");
    const bundleAdapter = implementation("createBundleAdapter");
    const wrongAdapter = implementation("createWrongAdapter");
    const asyncStoreAdapter = implementation("createAsyncStoreAdapter");
    expect(storeAdapter).toBeDefined();
    expect(bundleAdapter).toBeDefined();
    expect(wrongAdapter).toBeDefined();
    expect(asyncStoreAdapter).toBeDefined();
    expect(graph.adapterPoints.some((point) => ["createStoreAdapter", "createBundleAdapter", "createWrongAdapter"].includes(point.name))).toBe(false);

    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#createLibraryService"),
      provenance: `passes-adapter:${storeAdapter!.source}`,
    }));
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#createLibraryService"),
      provenance: `passes-adapter:${bundleAdapter!.source}`,
    }));
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#createStoreService"),
      provenance: `passes-adapter:${storeAdapter!.source}`,
    }));
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#createStoreService"),
      provenance: `passes-adapter:${asyncStoreAdapter!.source}`,
    }));
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#createStoreService"),
      provenance: `forwards-port-input:${storeAdapter!.target}`,
    }));
    expect(graph.relations.some((relation) => relation.target.endsWith("#createWrongStoreService") &&
      relation.provenance === `passes-adapter:${wrongAdapter!.source}`)).toBe(false);

    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding" &&
      entry.targetId?.endsWith("#createDynamicService"))).toBe(true);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding" &&
      entry.targetId?.endsWith("#createSpreadService") && entry.dependency === "store")).toBe(true);
    expect(graph.bindings).toContainEqual(expect.objectContaining({
      operation: expect.stringContaining("#createWrongStoreService"),
      dependency: "store",
      status: "mismatched",
      candidates: [expect.objectContaining({ kind: "adapter", symbolId: wrongAdapter!.source })],
    }));
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding" &&
      entry.targetId?.endsWith("#createStoreService") && entry.file.endsWith("library.ts"))).toBe(true);
    expect(graph.unknown.filter((entry) => entry.reason === "unsupported-or-dynamic-composition-binding" &&
      entry.targetId?.endsWith("#createStoreService") && entry.file.endsWith("library.ts"))).toHaveLength(1);
    expect(graph.unknown.some((entry) => entry.targetId?.endsWith("#createLibraryService"))).toBe(false);
  });

  it("resolves imported adapter calls inside same-named object methods", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderPort { load(): string }
    `);
    const application = write(root, `${base}/application/service.ts`, `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(dependencies: { order: OrderPort }) { return dependencies.order.load(); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/order.ts`, `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export function createOrder(): OrderPort { return { load: () => "order" }; }
    `);
    const composition = write(root, `${base}/composition/register.ts`, `
      import { placeOrder } from "../application/service.js";
      import { createOrder } from "../infrastructure/adapters/order.js";
      export function register() {
        return ({ async createOrder() {
          return placeOrder({ order: await createOrder() });
        } }).createOrder();
      }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [port, application, adapter, composition],
    });

    expect(graph.unknown.some((entry) => entry.reason === "shadowed-composition-call")).toBe(false);
    expect(graph.relations.some((relation) => relation.kind === "composition" &&
      relation.provenance.startsWith("passes-adapter:"))).toBe(true);
  });

  it("decomposes a port-directory dependency aggregate into its typed port fields", () => {
    const root = repository();
    const base = "src/features/auth";
    const ports = write(root, `${base}/application/ports/auth.types.ts`, `
      export interface StorePort { load(): string }
      export type AuthDependencies = { store: StorePort; now(): number };
    `);
    const application = write(root, `${base}/application/service.ts`, `
      import type { AuthDependencies } from "./ports/auth.types.js";
      export function createAuthService(dependencies: AuthDependencies) { return dependencies.store.load(); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/store.ts`, `
      import type { StorePort } from "../../application/ports/auth.types.js";
      export function createStore(): StorePort { return { load: () => "auth" }; }
    `);
    const composition = write(root, `${base}/composition/register.ts`, `
      import { createAuthService } from "../application/service.js";
      import { createStore } from "../infrastructure/adapters/store.js";
      export function register() { return createAuthService({ store: createStore(), now: () => 0 }); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("auth") }],
      files: [ports, application, adapter, composition],
    });

    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding")).toBe(false);
    expect(graph.relations.some((relation) => relation.kind === "composition" && relation.provenance.startsWith("passes-adapter:"))).toBe(true);
  });
});
