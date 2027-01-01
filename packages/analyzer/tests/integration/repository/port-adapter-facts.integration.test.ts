/*
 * @scenario-id monoatlas-analyzer-repository-port-adapter-facts
 * @targets package:analyzer
 * @scenario collects server memory adapter relations with qualified module ownership
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: collects server memory adapter relations with qualified module ownership
 */

import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import zodManifest from "zod/package.json" with { type: "json" };

import { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import { observeSemanticPortTypes } from "#src/features/repository/composition/operations/typescript-observations.js";
import { collectPortAdapterFacts, collectServerPortAdapterFacts } from "#src/features/repository/composition/operations/typescript.js";

const roots: string[] = [];

function repository() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-port-adapter-"));
  roots.push(root);
  return root;
}

function write(root: string, relative: string, source: string) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, source);
  return filename;
}

function featureNodes(name: string, pathBase = `src/features/${name}`) {
  return [
    { nodeId: "feature.application", owner: name, path: `${pathBase}/application`, role: "application", kind: "directory" },
    { nodeId: "feature.ports-dir", owner: name, path: `${pathBase}/application/ports`, role: "application", kind: "directory" },
    { nodeId: "feature.infrastructure", owner: name, path: `${pathBase}/infrastructure`, role: "infrastructure", kind: "directory" },
    { nodeId: "feature.adapters-dir", owner: name, path: `${pathBase}/infrastructure/adapters`, role: "infrastructure", kind: "directory" },
    { nodeId: "feature.composition", owner: name, path: `${pathBase}/composition`, role: "composition", kind: "directory" },
    { nodeId: "feature.ui", owner: name, path: `${pathBase}/ui`, role: "ui", kind: "directory" },
  ];
}

function references(...names: string[]) {
  return names.flatMap((name) => featureNodes(name));
}

function queryFeatureReference(name: string) {
  return {
    profile: "feature-layered",
    version: 2,
    decisionRecord: [{ id: "server-cache-library", value: "tanstack-query", active: true }],
    extensionRecord: [{ id: "server-cache", enabled: true }],
    nodes: featureNodes(name),
  };
}

function settings(root: string) {
  return { root, alias: "@", paths: { source: "src", features: "src/features" } };
}

function serverContext(applicationId: string, unitId: string, workspaceId: string, base: string) {
  return { applicationId, unitId, workspaceId, boundaries: [
    { nodeId: "feature.application", path: `${base}/application`, role: "application" },
    { nodeId: "feature.ports-dir", path: `${base}/application/ports`, role: "application" },
    { nodeId: "feature.infrastructure", path: `${base}/infrastructure`, role: "infrastructure" },
    { nodeId: "feature.adapters-dir", path: `${base}/infrastructure/adapters`, role: "infrastructure" },
    { nodeId: "feature.composition", path: `${base}/composition`, role: "composition" },
    { nodeId: "module.presentation", path: `${base}/presentation`, role: "presentation" },
  ] };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

function semanticProject(root: string, files: string[], name = "tsconfig.json") {
  const config = write(root, name, JSON.stringify({
    compilerOptions: { strict: true, skipLibCheck: true, types: [], module: "NodeNext", target: "ES2022", noEmit: true },
    files: files.map((file) => path.relative(root, file)),
  }));
  return { path: config, fileNames: files };
}

function installZodFixture(root: string) {
  const zod = path.dirname(createRequire(import.meta.url).resolve("zod/package.json"));
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });
  fs.symlinkSync(zod, path.join(root, "node_modules/zod"), "dir");
  write(root, "package.json", JSON.stringify({ type: "module", dependencies: { zod: zodManifest.version } }));
}

describe("collectPortAdapterFacts", () => {
  it("retains uncertainty for imported type computations over value types", () => {
    const root = repository();
    const base = "src/features/orders/application";
    const forms = [
      ["named", 'import type { z } from "zod";', "z.infer<typeof schema>"],
      ["namespace", 'import type * as z from "zod";', "z.infer<typeof schema>"],
      ["direct", 'import type { infer as Infer } from "zod";', "Infer<typeof schema>"],
      ["inline", "", 'import("zod").infer<typeof schema>'],
    ];
    const files = forms.map(([name, imports, type]) => write(root, `${base}/${name}.ts`, `
      ${imports}
      declare const schema: unknown;
      type View = ${type};
      export function read(view: View) { return view; }
    `));
    const ordinary = write(root, `${base}/ordinary.ts`, `
      import type * as models from "external-models";
      export function read(view: models.View<string>) { return view; }
    `);
    const port = write(root, `${base}/ports/order-port.ts`, `export interface OrderPort<T> { read(): T }`);
    const local = write(root, `${base}/local.ts`, `
      import type * as ports from "./ports/order-port.js";
      declare const schema: string;
      export function read(port: ports.OrderPort<typeof schema>) { return port.read(); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: featureNodes("orders") }], files: [...files, ordinary, port, local] });
    expect(graph.status).toBe("unknown");
    expect(graph.unknown.map(({ file, reason }) => ({ file, reason }))).toEqual(forms
      .map(([name]) => ({ file: `${base}/${name}.ts`, reason: "unresolved-application-port-use" }))
      .sort((left, right) => left.file.localeCompare(right.file)));
    expect(graph.relations.filter(({ kind }) => kind === "use")).toEqual([
      expect.objectContaining({ target: `orders::${base}/ports/order-port.ts#OrderPort`, location: expect.objectContaining({ file: `${base}/local.ts` }) }),
    ]);
  });

  it("observes computed Zod data and the declaration of named ports across equivalent import forms", () => {
    const root = repository();
    installZodFixture(root);
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderPort { read(): string }
      export type CallablePort = () => string;
    `);
    const schema = write(root, `${base}/domain/schema.ts`, `
      import { z } from "zod";
      import type { OrderPort, CallablePort } from "../application/ports/order-port.js";
      export const plain = z.object({ id: z.string(), nested: z.array(z.object({ ok: z.boolean() })) });
      export const named = z.custom<OrderPort>();
      export const callable = z.custom<CallablePort>();
      export const transformed = z.string().transform((id): OrderPort => ({ read: () => id }));
      export const nested = z.object({ port: named, plain });
      export const combined = z.custom<OrderPort & { label: string }>();
      export const anonymous = z.string().transform((id) => () => id);
      export const unknown = z.unknown();
      export const any = z.any();
    `);
    const forms = [
      ["named", 'import type { z } from "zod";', "z.infer"],
      ["namespace", 'import type * as z from "zod";', "z.infer"],
      ["alias", 'import type { z as validator } from "zod";', "validator.infer"],
      ["direct", 'import type { infer as Infer } from "zod";', "Infer"],
      ["output", 'import type { output as Output } from "zod";', "Output"],
      ["inline", "", 'import("zod").infer'],
    ];
    const uses = forms.map(([label, imports, infer]) => write(root, `${base}/application/${label}.ts`, `
      ${imports}
      import { plain, named, callable, transformed, nested, combined, anonymous, unknown, any } from "../domain/schema.js";
      type View = ${infer}<typeof nested>;
      export function useData(value: ReadonlyMap<string, ${infer}<typeof plain>>) { return value; }
      export function usePort(value: ${infer}<typeof named>) { return value; }
      export function useCallable(value: ${infer}<typeof callable>) { return value; }
      export function useTransform(value: ${infer}<typeof transformed>) { return value; }
      export function useNested(value: View) { return value; }
      export function useIntersection(value: ${infer}<typeof combined>) { return value; }
      export function useIndexed(value: View['port']) { return value; }
      export function useIndexedData(value: View['plain']) { return value; }
      export function useAnonymous(value: ${infer}<typeof anonymous>) { return value; }
      export function useUnknown(value: ${infer}<typeof unknown>) { return value; }
      export function useAny(value: ${infer}<typeof any>) { return value; }
    `));
    const adapter = write(root, `${base}/infrastructure/adapters/adapter.ts`, `
      import { z } from "zod";
      import { plain, transformed, anonymous } from "../../domain/schema.js";
      export const createPort = (): z.infer<typeof transformed> => ({ read: () => "" });
      export const createData = (): z.infer<typeof plain> => ({ id: "", nested: [] });
      export const createAnonymous = (): z.infer<typeof anonymous> => () => "";
    `);
    const files = [port, schema, adapter, ...uses];
    const project = semanticProject(root, files);
    const observation = observeSemanticPortTypes(root, [project]);
    expect(observation.current()).toBe(true);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), semanticPortTypes: observation.types,
      references: [{ nodes: featureNodes("orders") }], files });
    for (const [label] of forms) {
      const file = `${base}/application/${label}.ts`;
      const relations = graph.relations.filter(({ location, kind }) => location.file === file && kind === "use");
      expect(relations.map(({ target }) => target.split("#")[1]).sort()).toEqual(["CallablePort", "OrderPort", "OrderPort", "OrderPort", "OrderPort", "OrderPort"]);
      expect(graph.unknown.filter((entry) => entry.file === file).map(({ reasonDetail }) => reasonDetail).sort()).toEqual([
        "unresolved-semantic-callable-owner", "unresolved-semantic-type", "unresolved-semantic-type",
      ]);
    }
    expect(graph.adapterPoints.map(({ name, status }) => [name, status])).toEqual(expect.arrayContaining([
      ["createPort", "declared"], ["createData", "invalid"], ["createAnonymous", "unknown"],
    ]));
    expect(observation.paths.some((file) => file.includes("zod") && /\.d\.[cm]?ts$/.test(file))).toBe(true);
    write(root, `${base}/domain/schema.ts`, "export const plain = 0;");
    expect(observation.current()).toBe(false);
  });

  it("retains specific uncertainty for invalid, ambiguous and mismatched compiler inputs", () => {
    const root = repository();
    installZodFixture(root);
    const base = "src/features/orders/application";
    const file = write(root, `${base}/use.ts`, `
      import { z } from "zod";
      const schema = z.custom<Missing>();
      export function use(value: z.infer<typeof schema>) { return value; }
    `);
    const project = semanticProject(root, [file]);
    const inspect = (semanticPortTypes: ReturnType<typeof observeSemanticPortTypes>["types"], sources?: Map<string, string>) =>
      collectPortAdapterFacts({ root, settings: settings(root), semanticPortTypes, references: [{ nodes: featureNodes("orders") }],
        files: [file], sources }).unknown.map(({ reasonDetail }) => reasonDetail);
    expect(inspect(observeSemanticPortTypes(root, [project]).types)).toEqual(["unreliable-semantic-project"]);
    const second = semanticProject(root, [file], "tsconfig.other.json");
    expect(inspect(observeSemanticPortTypes(root, [project, second]).types)).toEqual(["ambiguous-semantic-project"]);
    const observed = observeSemanticPortTypes(root, [project]);
    expect(inspect(observed.types, new Map([[file, fs.readFileSync(file, "utf8") + "\n"]]))).toEqual(["semantic-source-mismatch"]);
  });

  it("closes recursive data and retains port identities through numeric and recursive indexed accesses", () => {
    const root = repository();
    installZodFixture(root);
    const base = "src/features/orders/application";
    const port = write(root, `${base}/ports/order-port.ts`, "export type OrderPort = () => string;");
    const file = write(root, `${base}/use.ts`, `
      import { z } from "zod";
      import type { OrderPort } from "./ports/order-port.js";
      type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
      type Entry = { port: OrderPort; next: Entry | null };
      const data = z.custom<Json>();
      const entries = z.object({ rows: z.array(z.custom<Entry>()), dictionary: z.record(z.string(), z.custom<Entry>()) });
      type View = z.infer<typeof entries>;
      export function useData(value: z.infer<typeof data>) { return value; }
      export function useArray(value: View["rows"][number]) { return value; }
      export function useRecord(value: View["dictionary"][string]) { return value; }
      export function useRecursive(value: View["rows"][number]["next"]) { return value; }
      export function useDirect(value: View["rows"][number]["port"]) { return value; }
    `);
    const observation = observeSemanticPortTypes(root, [semanticProject(root, [port, file])]);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), semanticPortTypes: observation.types,
      references: [{ nodes: featureNodes("orders") }], files: [port, file] });
    expect(graph.unknown).toEqual([]);
    expect(graph.relations.filter(({ kind }) => kind === "use").map(({ target }) => target)).toEqual(
      Array(4).fill(`orders::${base}/ports/order-port.ts#OrderPort`));
  });

  it("fingerprints dependency declarations and extended compiler configuration used by inferred types", () => {
    const root = repository();
    installZodFixture(root);
    const base = "src/features/orders/application";
    const file = write(root, `${base}/use.ts`, `
      import { z } from "zod";
      import type { Payload } from "payload";
      const schema = z.custom<Payload>();
      export function use(value: z.infer<typeof schema>) { return value; }
    `);
    write(root, "node_modules/payload/package.json", '{"name":"payload","types":"index.d.ts"}');
    const declaration = write(root, "node_modules/payload/index.d.ts", "export type Payload = { id: string };");
    const shared = write(root, "base.json", '{"compilerOptions":{"strict":true,"skipLibCheck":true,"types":[],"module":"NodeNext","target":"ES2022"}}');
    const config = write(root, "tsconfig.json", JSON.stringify({ extends: "./base.json", files: [path.relative(root, file)] }));
    const project = { path: config, fileNames: [file] };
    const first = observeSemanticPortTypes(root, [project]);
    expect(first.paths).toEqual(expect.arrayContaining([declaration, shared]));
    const inspect = (types: typeof first.types) =>
      collectPortAdapterFacts({ root, settings: settings(root), semanticPortTypes: types,
        references: [{ nodes: featureNodes("orders") }], files: [file] });
    expect(inspect(first.types).status).toBe("observed");
    fs.writeFileSync(declaration, "export type Payload = () => string;");
    expect(first.current()).toBe(false);
    const second = observeSemanticPortTypes(root, [project]);
    expect(second.fingerprint).not.toBe(first.fingerprint);
    expect(inspect(second.types).unknown).toEqual([expect.objectContaining({ reasonDetail: "unresolved-semantic-callable-owner" })]);
    fs.writeFileSync(shared, '{"compilerOptions":{"strict":true,"skipLibCheck":true,"types":[],"module":"NodeNext","target":"ES2024"}}');
    expect(second.current()).toBe(false);
  });

  it("uses the declaration output of a referenced TypeScript project", () => {
    const root = repository();
    installZodFixture(root);
    const base = "src/features/orders/application";
    const source = write(root, "lib/src/payload.ts", "export interface Payload { id: string }");
    const output = write(root, "lib/dist/payload.d.ts", "export interface Payload { id: string }");
    const dependency = write(root, "lib/tsconfig.json", JSON.stringify({
      compilerOptions: { strict: true, composite: true, rootDir: "src", outDir: "dist", module: "NodeNext", types: [] },
      files: ["src/payload.ts"],
    }));
    const file = write(root, `${base}/use.ts`, `
      import { z } from "zod";
      import type { Payload } from "../../../../lib/src/payload.js";
      const schema = z.custom<Payload>();
      export function use(value: z.infer<typeof schema>) { return value; }
    `);
    const config = write(root, "tsconfig.json", JSON.stringify({
      compilerOptions: { strict: true, skipLibCheck: true, types: [], module: "NodeNext", target: "ES2022", noEmit: true },
      files: [path.relative(root, file)], references: [{ path: "lib" }],
    }));
    const projects = [{ path: config, fileNames: [file], references: [dependency] }, { path: dependency, fileNames: [source] }];
    const inspect = () => {
      const observation = observeSemanticPortTypes(root, projects);
      const graph = collectPortAdapterFacts({ root, settings: settings(root), semanticPortTypes: observation.types,
        references: [{ nodes: featureNodes("orders") }], files: [file] });
      return { observation, graph };
    };
    const first = inspect();
    expect(first.observation.paths).toEqual(expect.arrayContaining([dependency, output]));
    expect(first.graph.status).toBe("observed");
    fs.rmSync(output);
    expect(first.observation.current()).toBe(false);
    expect(inspect().graph.unknown).toEqual([expect.objectContaining({ reasonDetail: "unreliable-semantic-project" })]);
  });

  it("limits a directly inferred type parameter to its conditional true branch", () => {
    const root = repository();
    const base = "src/features/orders/application";
    const application = write(root, `${base}/orders.ts`, `
      type View = { id: string } extends infer Operation
        ? Operation extends unknown ? Omit<Operation, "request"> : never : never;
      export function read(view: View) { return view; }
    `);
    const outside = write(root, `${base}/outside.ts`, `
      type Invalid = string extends infer Operation ? Operation : Operation;
      export function read(view: Invalid) { return view; }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: featureNodes("orders") }], files: [application, outside] });
    expect(graph.unknown).toEqual([
      expect.objectContaining({ file: `${base}/outside.ts`, reasonDetail: "unresolved-type:Operation" }),
    ]);
  });

  it("recognizes Iterable and AbortController globals while respecting local declarations", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `export interface OrderPort { find(): string }`);
    const application = write(root, `${base}/application/orders.ts`, `
      import type { OrderPort } from "./ports/order-port.js";
      export function find(port: OrderPort, owners: Iterable<string>, controller: AbortController) { return port.find(); }
    `);
    const globalGraph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: featureNodes("orders") }], files: [port, application] });
    expect(globalGraph.unknown).toEqual([]);

    const shadowed = write(root, `${base}/application/shadowed.ts`, `
      interface Iterable<T> { value: MissingType }
      export function find(owners: Iterable<string>) { return owners.value; }
    `);
    const shadowedGraph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: featureNodes("orders") }], files: [shadowed] });
    expect(shadowedGraph.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: "unresolved-application-port-use", reasonDetail: "unresolved-type:MissingType" }),
    ]));
  });

  for (const host of ["server", "client"]) {
    it.each([
      ["", 1],
      ["(error)", 1],
      ["({ message: error })", 1],
      ["(placeOrder)", 0],
      ["({ run: placeOrder })", 0],
      ["([placeOrder])", 0],
    ])(`resolves ${host} application calls inside catch %s according to its binding`, (binding, expected) => {
      const root = repository();
      const base = host === "server" ? "server/src/modules/orders" : "src/features/orders";
      const inbound = host === "server" ? "presentation" : "ui";
      const application = write(root, `${base}/application/place-order.ts`, `
        export function placeOrder() { return "order"; }
      `);
      const entry = write(root, `${base}/${inbound}/orders-handler.ts`, `
        import { placeOrder } from "../application/place-order.js";
        export function handleOrder() {
          try { throw new Error("retry"); }
          catch ${binding} { placeOrder(); }
          placeOrder();
        }
      `);
      const input = { root, settings: settings(root), files: [application, entry] };
      const graph = host === "server"
        ? collectServerPortAdapterFacts({ ...input, boundaryContexts: [serverContext("api", "orders", "workspace", base)] })
        : collectPortAdapterFacts({ ...input, references: [{ nodes: featureNodes("orders", base) }] });

      expect(graph.status).toBe("observed");
      expect(graph.unknown).toEqual([]);
      const bindings = graph.relations.filter((relation) => relation.kind === "binding");
      expect(bindings).toHaveLength(expected + 1);
      const target = graph.symbols.find((symbol) => symbol.name === "placeOrder");
      expect(bindings.every((relation) => relation.target === target!.id)).toBe(true);
    });
  }

  it("collects server memory adapter relations with qualified module ownership", () => {
    const root = repository();
    const base = "apps/orders/src/modules/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderPort { load(id: string): string }
      export interface AuditPort { write(event: string): void }
    `);
    const application = write(root, `${base}/application/place-order.ts`, `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(port: OrderPort) { return port.load("one"); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/memory.ts`, `
      import type { OrderPort, AuditPort } from "../../application/ports/order-port.js";
      export const createMemoryAdapter: () => OrderPort & AuditPort = () => ({
        load: () => "one", write: () => {},
      });
    `);
    const composition = write(root, `${base}/composition/orders.ts`, `
      import { placeOrder } from "../application/place-order.js";
      import { createMemoryAdapter } from "../infrastructure/adapters/memory.js";
      export function runOrders() { return placeOrder(createMemoryAdapter()); }
    `);
    const presentation = write(root, `${base}/presentation/orders-handler.ts`, `
      import { placeOrder } from "../application/place-order.js";
      export function handleOrder(port: unknown) { return placeOrder(port as never); }
    `);
    const graph = collectServerPortAdapterFacts({
      root,
      settings: settings(root),
      boundaryContexts: [serverContext("orders-app", "orders", "workspace-a", `apps/orders/src/modules/orders`)],
      files: [port, application, adapter, composition, presentation],
    });

    expect(graph.relations.map(({ kind }) => kind)).toEqual(expect.arrayContaining([
      "declaration", "use", "implementation", "composition", "binding",
    ]));
    expect(graph.adapterPoints[0].ports).toHaveLength(2);
    expect(graph.boundaries.every((boundary) => boundary.owner.startsWith("server:") && boundary.repositoryOwner && "applicationId" in boundary.repositoryOwner && boundary.repositoryOwner.applicationId === "orders-app")).toBe(true);
    expect(graph.symbols.every((symbol) => symbol.id.startsWith("server:%5B%22orders-app%22") &&
      Boolean(symbol.repositoryOwner))).toBe(true);
    expect(graph.relations.some((relation) => relation.kind === "implementation" &&
      relation.target.startsWith("server:%5B%22orders-app%22"))).toBe(true);
  });

  it("keeps duplicate module identifiers distinct across server applications and reports unsupported forms", () => {
    const root = repository();
    const firstBase = "apps/one/src/modules/catalog";
    const secondBase = "apps/two/src/modules/catalog";
    const firstPort = write(root, `${firstBase}/application/ports/catalog-port.ts`, `export interface CatalogPort { list(): string[] }`);
    const secondPort = write(root, `${secondBase}/application/ports/catalog-port.ts`, `export interface CatalogPort { list(): string[] }`);
    const firstAdapter = write(root, `${firstBase}/infrastructure/adapters/catalog.ts`, `
      import type { CatalogPort } from "../../application/ports/catalog-port.js";
      export class CatalogAdapter implements CatalogPort { list() { return []; } }
      export const wrapped = <T>(value: T) => value;
      export const dynamic = wrapped({ list: () => [] });
    `);
    const secondAdapter = write(root, `${secondBase}/infrastructure/adapters/catalog.ts`, `
      import type { CatalogPort } from "../../application/ports/catalog-port.js";
      export function createCatalogAdapter(): CatalogPort { return { list: () => [] }; }
    `);
    const graph = collectServerPortAdapterFacts({
      root,
      settings: settings(root),
      boundaryContexts: [
        serverContext("app-one", "catalog", "workspace", firstBase),
        serverContext("app-two", "catalog", "workspace", secondBase),
      ],
      files: [firstPort, secondPort, firstAdapter, secondAdapter],
    });

    const catalogPorts = graph.symbols.filter((symbol) => symbol.name === "CatalogPort");
    expect(catalogPorts).toHaveLength(2);
    expect(new Set(catalogPorts.map((symbol) => symbol.id)).size).toBe(2);
    expect(new Set(catalogPorts.map((symbol) => symbol.repositoryOwner && "applicationId" in symbol.repositoryOwner ? symbol.repositoryOwner.applicationId : undefined))).toEqual(new Set(["app-one", "app-two"]));
    expect(graph.adapterPoints.map((point) => point.name)).toContain("createCatalogAdapter");
    expect(graph.unknown.some((entry) => entry.reason === "class-adapter-unsupported" && entry.repositoryOwner && "applicationId" in entry.repositoryOwner && entry.repositoryOwner.applicationId === "app-one")).toBe(true);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-adapter-wrapper" && entry.repositoryOwner && "applicationId" in entry.repositoryOwner && entry.repositoryOwner.applicationId === "app-one")).toBe(true);
  });

  it("allows a clean server application without synthesizing port declarations", () => {
    const root = repository();
    const base = "apps/catalog/src/modules/catalog";
    const application = write(root, `${base}/application/list-catalog.ts`, `export function listCatalog() { return []; }`);
    const graph = collectServerPortAdapterFacts({
      root,
      settings: settings(root),
      boundaryContexts: [serverContext("catalog-app", "catalog", "workspace", base)],
      files: [application],
    });

    expect(graph.relations).toEqual([]);
    expect(graph.adapterPoints).toEqual([]);
    expect(graph.unknown).toEqual([]);
  });

  it("resolves named type-only re-exports and multiple explicitly declared ports", () => {
    const root = repository();
    const ports = write(root, "src/features/orders/application/ports/order-port.ts", `
      export interface OrderPort { load(id: string): Promise<OrderDto>; }
      export type AuditPort = { write(event: string): void };
      export interface OrderDto { id: string }
    `);
    const barrel = write(root, "src/features/orders/application/ports/index.ts", `
      export type { OrderPort as ReadOrderPort, AuditPort } from "./order-port.js";
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/http-order.ts", `
      import type { ReadOrderPort, AuditPort } from "@/features/orders/application/ports/index.js";
      export const createHttpOrderAdapter: () => ReadOrderPort & AuditPort = () => ({
        load: async (id) => ({ id }), write: () => {},
      });
      export const createSatisfiesAdapter = { load: () => ({ id: "" }), write: () => {} } satisfies ReadOrderPort & AuditPort;
      export const retryCount = 3;
      const privateHelper = () => 1;
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: references("orders") }],
      files: [ports, barrel, adapter],
    });

    expect(graph.apiVersion).toBe("monoatlas.ports-and-adapters/v1");
    expect(graph.status).toBe("observed");
    expect(graph.symbols.filter((symbol) => symbol.responsibilities.includes("outbound-port")).map((symbol) => symbol.name).sort())
      .toEqual(["AuditPort", "OrderPort"]);
    expect(graph.adapterPoints).toHaveLength(2);
    expect(graph.adapterPoints.find((point) => point.name === "createHttpOrderAdapter")).toMatchObject({ status: "declared", ports: expect.any(Array) });
    expect(graph.adapterPoints.find((point) => point.name === "createHttpOrderAdapter")!.ports).toHaveLength(2);
    expect(graph.adapterPoints.find((point) => point.name === "createSatisfiesAdapter")?.status).toBe("declared");
    expect(graph.relations.filter((relation) => relation.kind === "implementation")).toHaveLength(4);
  });

  it("recognizes directional ports and distinguishes inbound bindings from outbound implementations", () => {
    const root = repository();
    const base = "src/features/orders";
    const directionalNodes = [
      { nodeId: "feature.ports-in-dir", owner: "orders", path: `${base}/application/ports/in`, role: "application", kind: "directory" },
      { nodeId: "feature.ports-out-dir", owner: "orders", path: `${base}/application/ports/out`, role: "application", kind: "directory" },
      { nodeId: "feature.adapters-in-dir", owner: "orders", path: `${base}/infrastructure/adapters/in`, role: "infrastructure", kind: "directory" },
      { nodeId: "feature.adapters-out-dir", owner: "orders", path: `${base}/infrastructure/adapters/out`, role: "infrastructure", kind: "directory" },
    ];
    const inboundPort = write(root, `${base}/application/ports/in/place-order.ts`,
      `export type PlaceOrder = (orderId: string) => Promise<void>;`);
    const outboundPort = write(root, `${base}/application/ports/out/order-repository.ts`,
      `export interface OrderRepository { save(orderId: string): Promise<void> }`);
    const inboundAdapter = write(root, `${base}/infrastructure/adapters/in/order-handler.ts`, `
      import type { PlaceOrder } from "../../../application/ports/in/place-order.js";
      import type { OrderRepository } from "../../../application/ports/out/order-repository.js";
      export const createOrderHandler = (placeOrder: PlaceOrder) => (orderId: string) => placeOrder(orderId);
      export const createWrongHandler = (repository: OrderRepository) => repository.save;
      export const createUnannotatedHandler = (operation) => operation;
      export const objectHandler = { handle: (placeOrder: PlaceOrder) => placeOrder("1") };
    `);
    const outboundAdapter = write(root, `${base}/infrastructure/adapters/out/memory-orders.ts`, `
      import type { OrderRepository } from "../../../application/ports/out/order-repository.js";
      export const createMemoryOrders = (): OrderRepository => ({ save: async () => {} });
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: [...featureNodes("orders"), ...directionalNodes] }],
      files: [inboundPort, outboundPort, inboundAdapter, outboundAdapter],
    });

    const symbols = new Map(graph.symbols.map((symbol) => [symbol.name, symbol]));
    expect(symbols.get("PlaceOrder")).toMatchObject({ owner: "orders", direction: "in", responsibilities: ["inbound-port"] });
    expect(symbols.get("OrderRepository")).toMatchObject({ owner: "orders", direction: "out", responsibilities: ["outbound-port"] });
    const points = new Map(graph.adapterPoints.map((point) => [point.name, point]));
    expect(points.get("createOrderHandler")).toMatchObject({ owner: "orders", direction: "in", status: "declared",
      portBindings: [{ owner: "orders", direction: "in" }] });
    expect(points.get("createWrongHandler")).toMatchObject({ status: "invalid", reason: expect.stringContaining("inbound direction") });
    expect(points.get("createUnannotatedHandler")).toMatchObject({ status: "missing", direction: "in" });
    expect(points.get("objectHandler")).toMatchObject({ status: "unknown", direction: "in" });
    expect(points.get("createMemoryOrders")).toMatchObject({ owner: "orders", direction: "out", status: "declared",
      portBindings: [{ owner: "orders", direction: "out" }] });
    expect(graph.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "binding", source: points.get("createOrderHandler")!.symbolId,
        target: symbols.get("PlaceOrder")!.id, provenance: "explicit-inbound-port-parameter-type" }),
      expect.objectContaining({ kind: "implementation", source: points.get("createMemoryOrders")!.symbolId,
        target: symbols.get("OrderRepository")!.id }),
    ]));
    expect(graph.relations.some((relation) => relation.kind === "implementation" &&
      relation.source === points.get("createOrderHandler")!.symbolId)).toBe(false);
  });

  it("recognizes awaited async adapter factories returning a Promise of one port", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderPort { load(id: string): Promise<string> }
    `);
    const application = write(root, `${base}/application/place-order.ts`, `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(port: OrderPort) { return port.load("one"); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/async-order.ts`, `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export async function createAsyncOrderAdapter(): Promise<OrderPort> {
        return { load: async () => "one" };
      }
    `);
    const composition = write(root, `${base}/composition/orders.ts`, `
      import { placeOrder } from "../application/place-order.js";
      import { createAsyncOrderAdapter } from "../infrastructure/adapters/async-order.js";
      export async function runOrders() {
        return placeOrder(await createAsyncOrderAdapter());
      }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [port, application, adapter, composition],
    });

    const point = graph.adapterPoints.find((entry) => entry.name === "createAsyncOrderAdapter");
    expect(point).toMatchObject({ status: "declared", ports: [expect.stringContaining("#OrderPort")] });
    expect(new Set(point!.ports)).toHaveProperty("size", 1);
    expect(graph.relations.filter((relation) => relation.kind === "implementation" && relation.source === point!.symbolId))
      .toHaveLength(1);
    expect(graph.relations).toContainEqual(expect.objectContaining({
      kind: "composition",
      target: expect.stringContaining("#placeOrder"),
      provenance: `passes-adapter:${point!.symbolId}`,
    }));
    expect(graph.unknown).toEqual([]);
  });

  it("resolves indexed fields on generic types when the selected field is statically known", () => {
    const root = repository();
    const base = "src/features/orders";
    const ports = write(root, `${base}/application/ports/order-port.ts`, `
      import type { T } from "./external-callable.js";
      interface Box<Value> { metadata: { source: string }; value: Value }
      type Alias<Value> = Box<Value>;
      export interface OrderPort {
        metadata: Alias<() => void>["metadata"];
        load(): string;
      }
      export interface CallablePort {
        operation: Alias<() => void>["value"];
      }
      interface IndexedBox<Value> { [key: string]: Value }
      export interface CallableIndexPort {
        operation: IndexedBox<() => void>["operation"];
      }
      export interface ImportedCallablePort {
        operation: Alias<T>["value"];
      }
      export interface DynamicPort {
        operation: Alias<unknown>["value"];
      }
      export interface ShadowedGenericPort<T> {
        operation: Alias<T>["value"];
      }
      export interface RecursiveCandidate<T> {
        operation: RecursiveCandidate<T>["value"];
        value: T;
      }
    `);
    const importedCallable = write(root, `${base}/application/ports/external-callable.ts`, `export type T = () => void;`);
    const application = write(root, `${base}/application/orders.ts`, `
      import type { CallableIndexPort, CallablePort, DynamicPort, ImportedCallablePort, OrderPort, RecursiveCandidate, ShadowedGenericPort } from "./ports/order-port.js";
      export function loadOrder(port: OrderPort) { return port.load(); }
      export function callOperation(port: CallablePort) { return port.operation(); }
      export function callIndexedOperation(port: CallableIndexPort) { return port.operation(); }
      export function callImportedOperation(port: ImportedCallablePort) { return port.operation(); }
      export function invokeDynamic(port: DynamicPort) { return port.operation(); }
      export function invokeGeneric<Value>(port: ShadowedGenericPort<Value>) { return port.operation(); }
      export function invokeRecursive<Value>(port: RecursiveCandidate<Value>) { return port.operation(); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [ports, importedCallable, application],
    });

    expect(graph.symbols.some((symbol) => symbol.name === "OrderPort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "CallablePort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "CallableIndexPort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "ImportedCallablePort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "ShadowedGenericPort")).toBe(false);
    expect(graph.symbols.some((symbol) => symbol.name === "RecursiveCandidate")).toBe(false);
    expect(graph.unknown).toEqual(expect.arrayContaining([
      expect.objectContaining({ reason: "unresolved-application-port-use", reasonDetail: "unresolved-indexed-port-operation" }),
    ]));
  });

  it("resolves indexed fields re-exported by a workspace package while keeping unresolved external types unknown", () => {
    const root = repository();
    const packageRoot = path.join(root, "packages/library-domain");
    fs.mkdirSync(path.join(packageRoot, "types"), { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "package.json"), JSON.stringify({
      name: "@workspace/library-domain",
      exports: { ".": { types: "./types/index.d.ts", import: "./types/index.js" } },
    }));
    write(root, "packages/library-domain/types/index.d.ts", 'export * from "./baseline.js";');
    write(root, "packages/library-domain/types/baseline.d.ts", `
      export type SourceBaseline = { trustedOrigin: "catalog" | "cache" };
    `);
    fs.mkdirSync(path.join(root, "node_modules/@workspace"), { recursive: true });
    fs.symlinkSync("../../packages/library-domain", path.join(root, "node_modules/@workspace/library-domain"), "dir");
    const base = "src/features/orders";
    const ports = write(root, `${base}/application/ports/evidence.ts`, `
      import type { SourceBaseline } from "@workspace/library-domain";
      import type { ExternalEvidence } from "remote-schema";
      export type SourceEvidence = { origin: SourceBaseline["trustedOrigin"] };
      export type RemoteEvidence = { value: ExternalEvidence["value"] };
    `);
    const application = write(root, `${base}/application/evidence.ts`, `
      import type { RemoteEvidence, SourceEvidence } from "./ports/evidence.js";
      export function useSourceEvidence(value: SourceEvidence) { return value.origin; }
      export function useRemoteEvidence(value: RemoteEvidence) { return value.value; }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [ports, application],
      resolveTypeSpecifier: ({ specifier }) => specifier === "@workspace/library-domain"
        ? { status: "resolved", toWorkspaceId: "library-domain", sourceTarget: "packages/library-domain/types/index.d.ts" }
        : { status: "unresolved", reason: "Dependency is not installed for this importer." },
    });

    expect(graph.unknown).toEqual([
      expect.objectContaining({ reason: "unresolved-application-port-use", reasonDetail: "unresolved-indexed-port-operation" }),
    ]);
  });

  it("distinguishes a missing declaration, resolved helper, foreign port, and unresolved type", () => {
    const root = repository();
    const orderPort = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    write(root, "src/features/orders/application/ports/helpers.ts", `export interface Options { retry: number }`);
    const billingPort = write(root, "src/features/billing/application/ports/order-port.ts", `export interface BillingPort { load(): string }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/adapters.ts", `
      import type { Options } from "../../application/ports/helpers.js";
      import type { BillingPort } from "../../../billing/application/ports/order-port.js";
      import type { MissingPort } from "../../application/ports/missing.js";
      export function missing() { return { load() { return ""; } }; }
      export const helperOnly: Options = { retry: 1 };
      export const foreignOnly: BillingPort = { load: () => "" };
      export const unresolved: MissingPort = {};
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: [...references("orders"), ...featureNodes("billing")] }],
      files: [orderPort, billingPort, adapter],
    });
    const points = new Map(graph.adapterPoints.map((point) => [point.name, point]));

    expect(points.get("missing")!.status).toBe("missing");
    expect(points.get("helperOnly")).toMatchObject({ status: "invalid", ports: [] });
    expect(points.get("foreignOnly")).toMatchObject({ status: "invalid", ports: expect.arrayContaining([expect.stringContaining("billing::")]) });
    expect(points.get("unresolved")!.status).toBe("unknown");
    expect(graph.status).toBe("unknown");
  });

  it("reports unsupported named adapter aliases as unknown without creating points", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { run(): void }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/aliases.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      const actual: OrderPort = { run() {} };
      export const make = actual;
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, adapter],
    });

    expect(graph.adapterPoints).toEqual([]);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-adapter-declaration" && entry.name === "make")).toBe(true);
  });

  it("traces inherited adapter contracts through local interfaces", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      interface MemoryAdapter extends OrderPort { clear(): void }
      export function createMemoryAdapter(): MemoryAdapter { return { load: () => "", clear() {} }; }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, adapter],
    });

    expect(graph.adapterPoints[0]).toMatchObject({ status: "declared", ports: [expect.stringContaining("orders::")] });
    expect(graph.relations.some((relation) => relation.kind === "implementation" && relation.provenance === "explicit-exported-adapter-type")).toBe(true);
  });

  it("recognizes Promise factories while rejecting nested, array, and union port references", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { run(): void }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/wrapped.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      interface Wrapper { nested: OrderPort }
      export function array(): OrderPort[] { return []; }
      export function union(): OrderPort | string { return ""; }
      export function promise(): Promise<OrderPort> { return Promise.resolve({ run() {} }); }
      export function wrapped(): Wrapper { return { nested: { run() {} } }; }
      export const nested: { nested: OrderPort } = { nested: { run() {} } };
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, adapter],
    });
    const points = new Map(graph.adapterPoints.map((point) => [point.name, point]));

    expect(points.get("array")?.status).toBe("unknown");
    expect(points.get("union")?.status).toBe("unknown");
    expect(points.get("promise")?.status).toBe("declared");
    expect(points.get("wrapped")?.status).toBe("invalid");
    expect(points.get("nested")?.status).toBe("invalid");
    expect(graph.relations.filter((relation) => relation.kind === "implementation").map((relation) => relation.source))
      .toEqual([expect.stringContaining("#promise")]);
  });

  it("does not infer an adapter from a factory wrapper return type", () => {
    const root = repository();
    const port = write(root, "src/features/storage/application/ports/object-storage.ts", `
      export interface ObjectStorage { read(key: string): Promise<Uint8Array> }
    `);
    const application = write(root, "src/features/storage/application/read-object.ts", `
      import type { ObjectStorage } from "./ports/object-storage.js";
      export function readObject(storage: ObjectStorage) { return storage.read("key"); }
    `);
    const adapter = write(root, "src/features/storage/infrastructure/adapters/r2.ts", `
      import type { ObjectStorage } from "../../application/ports/object-storage.js";
      export function createR2Storage(): { storage: ObjectStorage; dispose(): void; checkConnection(): Promise<void> } {
        throw new Error("fixture");
      }
      export function createOptionalStorage(): { storage?: ObjectStorage; dispose(): void } {
        throw new Error("fixture");
      }
      export function createAuxiliaryRuntime(): { dispose(): void; checkConnection(): Promise<void> } {
        throw new Error("fixture");
      }
    `);
    const composition = write(root, "src/features/storage/composition/read-object.ts", `
      import { readObject } from "../application/read-object.js";
      import { createR2Storage, createOptionalStorage } from "../infrastructure/adapters/r2.js";
      export const required = () => readObject(createR2Storage());
      export const optional = () => readObject(createOptionalStorage());
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("storage") }],
      files: [port, application, adapter, composition],
    });
    const points = new Map(graph.adapterPoints.map((point) => [point.name, point]));

    expect(points.get("createR2Storage")).toMatchObject({ status: "invalid", ports: [] });
    expect(points.get("createOptionalStorage")).toMatchObject({ status: "invalid", ports: [] });
    expect(points.get("createAuxiliaryRuntime")).toMatchObject({ status: "invalid", ports: [] });
    expect(graph.relations.filter((relation) => relation.kind === "implementation")).toEqual([]);
    expect(graph.relations.some((relation) => relation.provenance.startsWith("passes-adapter:"))).toBe(false);
  });

  it("keeps ambiguous module targets unknown", () => {
    const root = repository();
    const first = write(root, "src/features/orders/application/ports/ambiguous.ts", `export interface AmbiguousPort { load(): string }`);
    const second = write(root, "src/features/orders/application/ports/ambiguous.tsx", `export interface AmbiguousPort { load(): string }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/ambiguous.ts", `
      import type { AmbiguousPort } from "../../application/ports/ambiguous.js";
      export const createAmbiguous: AmbiguousPort = { load: () => "" };
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [first, second, adapter],
    });

    expect(graph.adapterPoints[0]?.status).toBe("unknown");
    expect(graph.unknown.some((entry) => entry.reason === "unresolved-or-ambiguous-module")).toBe(true);
  });

  it("recognizes generated port example files through their owning ports boundary", () => {
    const root = repository();
    const examplePort = write(root, "src/features/orders/application/ports/_order-port.example.ts", `export interface OrderPort { load(): string }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/order-adapter.ts", `
      import type { OrderPort } from "../../application/ports/_order-port.example.js";
      export function createOrderAdapter(): OrderPort { return { load: () => "order" }; }
    `);
    const nodes = references("orders");
    nodes.push({
      nodeId: "feature.example.injected-operation.port-contract",
      owner: "orders",
      path: "src/features/orders/application/ports/_order-port.example.ts",
      role: "application",
      kind: "file",
    });
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes }],
      files: [examplePort, adapter],
    });

    expect(graph.adapterPoints[0].status).toBe("declared");
    expect(graph.symbols.some((symbol) => symbol.file.endsWith("_order-port.example.ts") && symbol.responsibilities.includes("outbound-port"))).toBe(true);
  });

  it("recognizes typed application use, direct UI binding, and factory composition", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    const application = write(root, "src/features/orders/application/place-order.ts", `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(dependencies: { order: OrderPort }, options: { signal: AbortSignal }) {
        return dependencies.order.load();
      }
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory-order.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export function createMemoryOrder(): OrderPort { return { load: () => "order" }; }
    `);
    const composition = write(root, "src/features/orders/composition/create-orders.ts", `
      import { placeOrder } from "../application/place-order.js";
      import { createMemoryOrder } from "../infrastructure/adapters/memory-order.js";
      export function createOrders() { return placeOrder({ order: createMemoryOrder() }); }
    `);
    const ui = write(root, "src/features/orders/ui/order-button.ts", `
      import { placeOrder } from "../application/place-order.js";
      export function onClick() { return placeOrder({ order: { load: () => "ui" } }); }
    `);

    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: references("orders") }],
      files: [port, application, adapter, composition, ui],
    });

    expect(graph.relations.some((relation) => relation.kind === "use" && relation.provenance === "typed-application-parameter")).toBe(true);
    expect(graph.relations.some((relation) => relation.kind === "binding" && relation.provenance === "direct-ui-application-call")).toBe(true);
    expect(graph.relations.some((relation) => relation.kind === "composition" && relation.provenance === "direct-adapter-factory-call")).toBe(true);
    expect(graph.relations.some((relation) => relation.kind === "composition" && relation.provenance.startsWith("passes-adapter:"))).toBe(true);
  });

  it("records per-field composition variants and distinguishes missing inputs from unsupported forms", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`,
      "export interface OrderStore { save(): void }");
    const application = write(root, `${base}/application/create-order.ts`, `
      import type { OrderStore } from "./ports/order-port.js";
      type Inputs = { primary: Pick<OrderStore, "save">; backup: OrderStore; optional?: OrderStore };
      export function createOrder(inputs: Inputs) { return inputs; }
      export function takeStore(store: OrderStore) { return store; }
      export function defaultStore(store: OrderStore = { save() {} }) { return store; }
      export function defaultField({ store = { save() {} } }: { store: OrderStore }) { return store; }
      export function withThis(this: unknown, store: OrderStore) { return store; }
      export function createApplicationStore(): OrderStore { return { save() {} }; }
    `);
    const adapters = write(root, `${base}/infrastructure/adapters/stores-adapter.ts`, `
      import type { OrderStore } from "../../application/ports/order-port.js";
      export function createDatabaseStore(): OrderStore { return { save() {} }; }
      export async function createAsyncStore(): Promise<OrderStore> { return { save() {} }; }
      export const memoryStore: OrderStore = { save() {} };
    `);
    const composition = write(root, `${base}/composition/orders.ts`, `
      import { createApplicationStore, createOrder, takeStore, defaultStore, defaultField, withThis } from "../application/create-order.js";
      import { createAsyncStore, createDatabaseStore, memoryStore } from "../infrastructure/adapters/stores-adapter.js";
      import { chooseRuntime } from "./runtime.js";
      import * as orderApplication from "../application/create-order.js";
      import type { OrderStore } from "../application/ports/order-port.js";
      function assemble(flag: boolean) {
        const preferred = flag ? createDatabaseStore() : memoryStore;
        const primary = preferred;
        return createOrder({ primary, backup: memoryStore });
      }
      export { assemble as production };
      export function localBag() {
        const dependencies = { primary: memoryStore, backup: createDatabaseStore() };
        return createOrder(dependencies);
      }
      export function callAliases() {
        const makeOrder = createOrder;
        return makeOrder({ primary: memoryStore, backup: memoryStore });
      }
      export function namespaceCall() {
        return orderApplication.createOrder({ primary: memoryStore, backup: memoryStore });
      }
      export function guarded(flag: boolean) {
        if (flag) return createOrder({ primary: memoryStore, backup: memoryStore });
        return null;
      }
      export function omit() { return createOrder({ primary: memoryStore }); }
      export function opaque(flag: boolean, resolve: () => OrderStore) {
        const primary = flag ? createDatabaseStore() : resolve();
        return createOrder({ primary, backup: memoryStore });
      }
      export function conditionalOmission(flag: boolean) {
        return createOrder(flag ? { primary: memoryStore } : { primary: createDatabaseStore() });
      }
      export function conditionalPresence(flag: boolean) {
        return createOrder(flag ? { primary: memoryStore, backup: memoryStore } : { primary: createDatabaseStore() });
      }
      export function conditionalNull(flag: boolean) {
        return createOrder({ primary: flag ? memoryStore : null, backup: undefined });
      }
      export function guardedSpread(flag: boolean) {
        return createOrder({ primary: memoryStore, backup: memoryStore, ...(flag ? { primary: createDatabaseStore() } : {}) });
      }
      export function modifiedBag(other: OrderStore) {
        const bag = { primary: memoryStore, backup: memoryStore };
        bag.primary = other;
        return createOrder(bag);
      }
      export function unknownSpread(args: [OrderStore], extras: object) {
        takeStore(...args);
        createOrder({ primary: memoryStore, ...extras });
      }
      export function forwarded(options: { store: OrderStore }) { return takeStore(options.store); }
      export function forwardedWrite(options: { store: OrderStore }, other: OrderStore) {
        options.store = other;
        return takeStore(options.store);
      }
      export function late() {
        const application = takeStore(later);
        const later = createDatabaseStore();
        return application;
      }
      export function shadowedCall(flag: boolean) {
        if (flag) { var takeStore = () => null; }
        return takeStore();
      }
      export const positional = withThis(memoryStore);
      export function harmless() { defaultStore(); defaultField({}); }
      export function composedApplication() { return takeStore(createApplicationStore()); }
      export function asyncValue() { return takeStore(createAsyncStore()); }
      export async function awaitedValue() { return takeStore(await createAsyncStore()); }
      export async function runtimeProperty(flag: boolean) {
        const runtime = await chooseRuntime(flag);
        return takeStore(runtime.storage);
      }
    `);
    const runtime = write(root, `${base}/composition/runtime.ts`, `
      import { createDatabaseStore } from "../infrastructure/adapters/stores-adapter.js";
      import type { OrderStore } from "../application/ports/order-port.js";
      import { createMemoryRuntime } from "./memory-runtime.js";
      export async function chooseRuntime(flag: boolean): Promise<{ storage: OrderStore }> {
        if (flag) return { storage: createDatabaseStore() };
        const runtime = createMemoryRuntime();
        return runtime;
      }
    `);
    const memoryRuntime = write(root, `${base}/composition/memory-runtime.ts`, `
      import { memoryStore } from "../infrastructure/adapters/stores-adapter.js";
      import type { OrderStore } from "../application/ports/order-port.js";
      export function createMemoryRuntime(): { storage: OrderStore } {
        const storage = memoryStore;
        return { storage };
      }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: featureNodes("orders") }],
      files: [port, application, adapters, composition, runtime, memoryRuntime],
    });

    const entries = (name: string) => graph.bindings.filter(({ entries }) => entries?.includes(name));
    const candidate = (name: string): unknown => {
      const symbolId: unknown = expect.stringContaining(`#${name}`);
      return expect.objectContaining({ kind: "adapter", symbolId });
    };
    expect(entries("production")).toEqual([
      expect.objectContaining({ dependency: "primary", status: "bound", candidates: [candidate("createDatabaseStore"), candidate("memoryStore")] }),
      expect.objectContaining({ dependency: "backup", status: "bound", candidates: [candidate("memoryStore")] }),
    ]);
    expect(entries("omit")).toEqual([
      expect.objectContaining({ dependency: "primary", status: "bound" }),
      expect.objectContaining({ dependency: "backup", status: "missing" }),
    ]);
    expect(entries("opaque")[0]).toMatchObject({
      dependency: "primary", status: "unknown", candidates: [candidate("createDatabaseStore")],
    });
    expect(entries("localBag").map(({ status }) => status)).toEqual(["bound", "bound"]);
    expect(entries("callAliases").map(({ status }) => status)).toEqual(["bound", "bound"]);
    expect(entries("namespaceCall").map(({ status }) => status)).toEqual(["bound", "bound"]);
    expect(entries("guarded").map(({ status }) => status)).toEqual(["bound", "bound"]);
    expect(entries("conditionalOmission").filter(({ dependency }) => dependency === "primary")
      .map(({ status }) => status).sort()).toEqual(["bound", "bound"]);
    expect(entries("conditionalOmission").filter(({ dependency }) => dependency === "backup")
      .map(({ status }) => status)).toEqual(["missing", "missing"]);
    expect(entries("conditionalPresence").filter(({ dependency }) => dependency === "backup")
      .map(({ status }) => status).sort()).toEqual(["bound", "missing"]);
    expect(entries("conditionalNull").map(({ status }) => status)).toEqual(["missing", "missing"]);
    expect(entries("guardedSpread").map(({ status }) => status)).toEqual(["bound", "bound", "bound"]);
    expect(entries("modifiedBag").map(({ status }) => status)).toEqual(["unknown", "unknown"]);
    expect(entries("runtimeProperty")).toEqual([
      expect.objectContaining({ status: "bound", candidates: [candidate("createDatabaseStore"), candidate("memoryStore")] }),
    ]);
    expect(entries("unknownSpread").map(({ status }) => status)).toEqual(["unknown", "unknown", "unknown"]);
    expect(entries("forwarded")[0]).toMatchObject({
      status: "bound", candidates: [expect.objectContaining({ kind: "forwarded", symbolId: expect.stringContaining("#OrderStore") })],
    });
    expect(entries("forwardedWrite")[0]).toMatchObject({ status: "unknown" });
    expect(entries("late")[0]).toMatchObject({ status: "unknown" });
    expect(entries("shadowedCall")).toEqual([]);
    expect(graph.unknown).toContainEqual(expect.objectContaining({
      reason: "shadowed-composition-call", entries: ["shadowedCall"],
    }));
    expect(entries("positional")[0]).toMatchObject({ parameter: 0, status: "bound" });
    expect(entries("composedApplication")[0]).toMatchObject({
      status: "bound",
      candidates: [expect.objectContaining({ kind: "application", symbolId: expect.stringContaining("#createApplicationStore") })],
    });
    expect(entries("asyncValue")[0]).toMatchObject({ status: "unknown" });
    expect(entries("awaitedValue")[0]).toMatchObject({ status: "bound", candidates: [candidate("createAsyncStore")] });
    expect(entries("harmless")).toEqual([]);
    expect(graph.compositionEntries).toContainEqual(expect.objectContaining({ name: "harmless", hasApplicationCall: true }));
    expect(graph.compositionEntries.map(({ name }) => name)).not.toContain("assemble");
  });

  it("traces the requested outbound port through an explicitly typed forwarded intersection", () => {
    const root = repository();
    const base = "src/features/orders";
    const contracts = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderStore { save(): void }
      export interface ArchiveStore { save(): void }
    `);
    const operation = write(root, `${base}/application/save-order.ts`, `
      import type { OrderStore } from "./ports/order-port.js";
      export function saveOrder(store: OrderStore) { return store.save(); }
    `);
    const options = write(root, `${base}/composition/options.ts`, `
      import type { ArchiveStore, OrderStore } from "../application/ports/order-port.js";
      export type Options = { store: ArchiveStore & OrderStore };
    `);
    const composition = write(root, `${base}/composition/setup.ts`, `
      import type { ArchiveStore, OrderStore } from "../application/ports/order-port.js";
      import { saveOrder } from "../application/save-order.js";
      import type { Options } from "./options.js";
      export const fromField = (options: Options) => saveOrder(options.store);
      export const fromParameter = (store: OrderStore & { readonly id: string }) => saveOrder(store);
      export const wrongPort = (store: ArchiveStore & { readonly id: string }) => saveOrder(store);
      export const union = (store: OrderStore | ArchiveStore) => saveOrder(store);
      export const erased = (store: OrderStore & (ArchiveStore & any)) => saveOrder(store);
    `);
    const graph = collectPortAdapterFacts({
      root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [contracts, operation, options, composition],
    });

    expect(graph.bindings.map(({ entries, status }) => [entries?.[0], status])).toEqual([
      ["fromField", "bound"], ["fromParameter", "bound"],
      ["wrongPort", "unknown"], ["union", "unknown"], ["erased", "unknown"],
    ]);
    for (const binding of graph.bindings.filter(({ status }) => status === "bound")) {
      expect(binding.candidates).toEqual([
        expect.objectContaining({ kind: "forwarded", symbolId: expect.stringMatching(/#OrderStore$/) }),
      ]);
    }
  });

  it("recovers named port identities from contextual function and method parameters", () => {
    const root = repository();
    const base = "src/features/orders";
    const ports = write(root, `${base}/application/ports/order-port.ts`, `
      export type DeliverOrder = () => void;
      export type OtherDelivery = () => void;
      export interface SavePort { run(): void }
      export interface RestorePort { run(): void }
    `);
    const contracts = write(root, `${base}/application/contracts.ts`, `
      import type { DeliverOrder as Delivery, OtherDelivery, SavePort, RestorePort } from "./ports/order-port.js";
      type Alias = Delivery;
      export type Start = (input: string, deliver: Alias) => void;
      export type Runtime = {
        save(port: SavePort): void;
        restore(port: RestorePort): void;
      };
      export type Wrong = (deliver: OtherDelivery) => void;
      export interface Overloaded {
        (deliver: Delivery): void;
        (deliver: OtherDelivery): void;
      }
      export type Optional = (deliver?: Delivery) => void;
      export type WithField = (ports: { deliver: Delivery }) => void;
    `);
    const operations = write(root, `${base}/application/operations.ts`, `
      import type { DeliverOrder, SavePort, RestorePort } from "./ports/order-port.js";
      export function publish(deliver: DeliverOrder) { deliver(); }
      export function save(port: SavePort) { port.run(); }
      export function restore(port: RestorePort) { port.run(); }
    `);
    const composition = write(root, `${base}/composition/setup.ts`, `
      import type { Start, Runtime, Wrong, Overloaded, Optional, WithField } from "../application/contracts.js";
      import type { DeliverOrder, OtherDelivery } from "../application/ports/order-port.js";
      import { publish, save, restore } from "../application/operations.js";
      export const start: Start = (input, deliver) => publish(deliver);
      const runtime: Runtime = {
        save(port) { save(port); },
        restore(port) { restore(port); },
      };
      export const direct = (input: string, deliver: DeliverOrder) => publish(deliver);
      export const field: WithField = (ports) => publish(ports.deliver);
      export const wrong: Wrong = deliver => publish(deliver);
      export const explicitWrong: Start = (input, deliver: OtherDelivery) => publish(deliver);
      export const overloaded: Overloaded = deliver => publish(deliver);
      export const optional: Optional = deliver => publish(deliver);
      export const shadowed: Start = (input, deliver) => {
        { const deliver = getValue(); publish(deliver); }
      };
      export const reassigned: Start = (input, deliver) => {
        deliver = getValue();
        publish(deliver);
      };
      export const dynamic = deliver => publish(deliver);
      export function absent() { publish(); }
      export function shadowedType() {
        type Start = (deliver: OtherDelivery) => void;
        const start: Start = deliver => publish(deliver);
      }
      export function genericShadow<DeliverOrder>() {
        const start: (deliver: DeliverOrder) => void = deliver => publish(deliver);
      }
      export const capturedWrite: Start = (input, deliver) => {
        const change = () => { deliver = getValue(); };
        change();
        publish(deliver);
      };
    `);
    const graph = collectPortAdapterFacts({
      root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [ports, contracts, operations, composition],
    });

    expect(graph.bindings.map(({ entries, status }) => [entries?.[0], status])).toEqual([
      ["start", "bound"], [undefined, "bound"], [undefined, "bound"],
      ["direct", "bound"], ["field", "bound"], ["wrong", "unknown"],
      ["explicitWrong", "unknown"], ["overloaded", "unknown"], ["optional", "unknown"],
      ["shadowed", "unknown"], ["reassigned", "unknown"], ["dynamic", "unknown"],
      ["absent", "missing"], [undefined, "unknown"], [undefined, "unknown"], ["capturedWrite", "unknown"],
    ]);
    const expectedPorts = ["DeliverOrder", "SavePort", "RestorePort", "DeliverOrder", "DeliverOrder"];
    for (const [index, port] of expectedPorts.entries()) {
      const id = `orders::${base}/application/ports/order-port.ts#${port}`;
      expect(graph.bindings[index]).toMatchObject({
        ports: [id], candidates: [{ kind: "forwarded", symbolId: id }],
      });
    }
  });

  it("recognizes explicitly typed same-owner composition providers and preserves their declarations", () => {
    const root = repository();
    const base = "src/features/orders";
    const ports = write(root, `${base}/application/ports/order-port.ts`, `
      export type Start = () => void;
      export type OtherStart = () => void;
      export interface Runtime { run(): void }
      export interface OtherRuntime { run(): void }
      export interface StoreOperations { run(): void }
    `);
    const operation = write(root, `${base}/application/create-order.ts`, `
      import type { Start, Runtime, StoreOperations } from "./ports/order-port.js";
      export function createOrder(deps: { start: Start; runtime: Runtime }) { return deps; }
      export function takeStart(start: Start) { start(); }
      export function takeRuntime(runtime: Runtime) { runtime.run(); }
      export function takeStoreOperations(operations: StoreOperations) { operations.run(); }
      export function applicationRuntime(): Runtime { return { run() {} }; }
    `);
    const providers = write(root, `${base}/composition/providers.ts`, `
      import type { Start, OtherStart, Runtime, OtherRuntime } from "../application/ports/order-port.js";
      export const start: Start = () => {};
      export function runtime(): Runtime { return { run() {} }; }
      export const wrongStart: OtherStart = () => {};
      export function wrongRuntime(): OtherRuntime { return { run() {} }; }
      export function inferred() { return { run() {} }; }
      export const asserted = (() => {}) as Start;
      export let mutable: Start = () => {};
      export async function asyncRuntime(): Promise<Runtime> { return runtime(); }
      export function overloaded(): Runtime;
      export function overloaded(value?: string): Runtime { return runtime(); }
    `);
    const adapters = write(root, `${base}/infrastructure/adapters/order-adapter.ts`, `
      import type { Start, Runtime } from "../../application/ports/order-port.js";
      export const adapterStart: Start = () => {};
      export function adapterRuntime(): Runtime { return { run() {} }; }
    `);
    const foreign = write(root, "src/features/other/composition/providers.ts", `
      import type { Start } from "../../orders/application/ports/order-port.js";
      export const foreignStart: Start = () => {};
    `);
    const composition = write(root, `${base}/composition/setup.ts`, `
      import type { Start, Runtime, StoreOperations } from "../application/ports/order-port.js";
      import { createOrder, takeStart, takeRuntime, takeStoreOperations, applicationRuntime } from "../application/create-order.js";
      import { start, runtime, wrongStart, wrongRuntime, inferred, asserted, mutable, asyncRuntime, overloaded } from "./providers.js";
      import { adapterStart, adapterRuntime } from "../infrastructure/adapters/order-adapter.js";
      import { foreignStart } from "../../other/composition/providers.js";
      const localStart: Start = () => {};
      const typedOperations: StoreOperations = { run() {} };
      function localRuntime(): Runtime { return { run() {} }; }
      export function typedObject() { return takeStoreOperations(typedOperations); }
      export const imported = () => createOrder({ start, runtime: runtime() });
      export function local() {
        const alias = localStart;
        const make = localRuntime;
        const value = make();
        return createOrder({ start: alias, runtime: value });
      }
      export function scoped() {
        const scopedStart: Start = () => {};
        return takeStart(scopedStart);
      }
      export const adapter = () => createOrder({ start: adapterStart, runtime: adapterRuntime() });
      export const application = () => takeRuntime(applicationRuntime());
      export const forward = (start: Start) => takeStart(start);
      export const wrong = () => createOrder({ start: wrongStart, runtime: wrongRuntime() });
      export const foreign = () => takeStart(foreignStart);
      export const wrongUse = () => createOrder({ start: start(), runtime });
      export const inferredValue = () => takeRuntime(inferred());
      export const assertedValue = () => takeStart(asserted);
      export const mutableValue = () => takeStart(mutable);
      export const conditional = (flag: boolean) => takeStart(flag ? start : getUnknown());
      export const shadow = (start: unknown) => takeStart(start);
      export const pending = () => takeRuntime(asyncRuntime());
      export const awaited = async () => takeRuntime(await asyncRuntime());
      export const ambiguous = () => takeRuntime(overloaded());
      export function reassigned() {
        const alias = runtime;
        alias = getUnknown();
        return takeRuntime(alias());
      }
    `);
    const graph = collectPortAdapterFacts({
      root, settings: settings(root), references: [{ nodes: references("orders", "other") }],
      files: [ports, operation, providers, adapters, foreign, composition],
    });
    const entries = (name: string) => graph.bindings.filter(({ entries }) => entries?.includes(name));
    for (const [entry, names, source] of [
      ["imported", ["start", "runtime"], "providers.ts"],
      ["local", ["localStart", "localRuntime"], "setup.ts"],
      ["scoped", ["scopedStart"], "setup.ts"],
      ["awaited", ["asyncRuntime"], "providers.ts"],
    ] as const) {
      expect(entries(entry)).toHaveLength(names.length);
      for (const [index, name] of names.entries()) {
        const symbolId = `orders::${base}/composition/${source}#${name}`;
        const symbol = graph.symbols.find(({ id }) => id === symbolId);
        expect(symbol).toMatchObject({ responsibilities: ["composition"], name });
        expect(entries(entry)[index]).toMatchObject({
          status: "bound", candidates: [{ kind: "composition", symbolId, location: symbol?.location }],
        });
        expect(graph.relations).toContainEqual(expect.objectContaining({
          kind: "composition", target: entries(entry)[index].operation, provenance: `passes-composition-provider:${symbolId}`,
        }));
        expect(graph.adapterPoints.some(point => point.symbolId === symbolId)).toBe(false);
      }
    }
    expect(entries("adapter").map(({ candidates }) => candidates[0]?.kind)).toEqual(["adapter", "adapter"]);
    expect(entries("application")[0]).toMatchObject({ status: "bound", candidates: [{ kind: "application" }] });
    expect(entries("typedObject")).toHaveLength(1);
    expect(entries("typedObject")[0]).toMatchObject({
      status: "bound", candidates: [{ kind: "composition", symbolId: `orders::${base}/composition/setup.ts#typedOperations` }],
    });
    expect(entries("forward")[0]).toMatchObject({ status: "bound", candidates: [{ kind: "forwarded" }] });
    for (const entry of ["wrong", "foreign", "wrongUse", "inferredValue", "assertedValue", "mutableValue", "shadow", "pending", "ambiguous", "reassigned"]) {
      expect(entries(entry).length).toBeGreaterThan(0);
      for (const binding of entries(entry)) expect(binding).toMatchObject({ status: "unknown", candidates: [] });
    }
    expect(entries("conditional")[0]).toMatchObject({ status: "unknown", candidates: [{ kind: "composition" }] });
  });

  it("resolves block-local aliases to owned port types without broad unknowns", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/store-port.ts", "export interface StorePort { save(): void }\n");
    const application = write(root, "src/features/orders/application/use-store.ts", `
      import type { StorePort } from "./ports/store-port.js";
      export function defineUse() {
        type Prepared = Awaited<Promise<StorePort>>;
        return function savePrepared(store: Prepared) { store.save(); };
      }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }], files: [port, application] });
    const portId = graph.portContracts.find(({ name }) => name === "StorePort")?.id;
    expect(portId).toBeDefined();
    expect(graph.uses).toContainEqual(expect.objectContaining({ port: portId, kind: "invocation", context: "production", status: "observed" }));
    expect(graph.unknown.some(({ reason }) => reason === "unresolved-type:Prepared")).toBe(false);
  });

  it("keeps optional port fields in generic application objects outside required bindings", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/store-port.ts", "export interface StorePort { save(): void }\n");
    const application = write(root, "src/features/orders/application/use-generic.ts", `
      import type { StorePort } from "./ports/store-port.js";
      interface OptionalStore<T> { store?: StorePort; value: T }
      export function inspect<T>({ store, value }: OptionalStore<T>) { store?.save(); return value; }
    `);
    const composition = write(root, "src/features/orders/composition/inspect.ts", `
      import { inspect } from "../application/use-generic.js";
      export function run() { return inspect({ value: "ready" }); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }], files: [port, application, composition] });
    expect(graph.bindings).toEqual([]);
    expect(graph.uses).toContainEqual(expect.objectContaining({ port: expect.stringContaining("#StorePort"),
      kind: "invocation", context: "production", status: "observed" }));
    expect(graph.unknown.some(({ reason }) => reason === "unresolved-composition-target-ports")).toBe(false);
  });

  it("maps only the concrete option argument of an imported generic plugin signature", () => {
    const root = repository();
    write(root, "node_modules/fastify/package.json", JSON.stringify({ name: "fastify", types: "fastify.d.ts" }));
    write(root, "node_modules/fastify/fastify.d.ts", `
      import { FastifyPluginAsync } from "./types/plugin";
      export type { FastifyPluginAsync };
    `);
    write(root, "node_modules/fastify/types/plugin.d.ts", `
      export type FastifyPluginAsync<Options, Server = object> =
        (instance: Server, options: Options) => Promise<void>;
    `);
    const port = write(root, "src/features/orders/application/ports/store-port.ts", "export interface StorePort { save(): void }\n");
    const options = write(root, "src/features/orders/application/store-options.ts", `
      import type { StorePort } from "./ports/store-port.js";
      export interface StoreOptions { repository?: StorePort }
    `);
    const application = write(root, "src/features/orders/application/save.ts", `
      import type { StorePort } from "./ports/store-port.js";
      export function save(repository: StorePort) { repository.save(); }
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory-store.ts", `
      import type { StorePort } from "../../application/ports/store-port.js";
      export function createMemoryStore(): StorePort { return { save() {} }; }
    `);
    const composition = write(root, "src/features/orders/composition/plugin.ts", `
      import type { FastifyPluginAsync as HostPlugin } from "fastify";
      import type { StoreOptions } from "../application/store-options.js";
      import { save } from "../application/save.js";
      import { createMemoryStore } from "../infrastructure/adapters/memory-store.js";
      type FastifyPluginAsync<T> = (instance: object, options: { value: T }) => Promise<void>;
      export const register: HostPlugin<StoreOptions> = async (_instance, options) => {
        const repository = options.repository ?? createMemoryStore();
        save(repository);
      };
      export const unrelated: FastifyPluginAsync<string> = async (_instance, options) => { void options.value; };
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [port, options, application, adapter, composition] });
    const registerBinding = graph.bindings.find(({ entries }) => entries?.includes("register"));
    expect(registerBinding).toMatchObject({ status: "bound", candidates: [
      { kind: "forwarded", symbolId: expect.stringContaining("#StorePort") },
      { kind: "adapter", symbolId: expect.stringContaining("#createMemoryStore") },
    ] });
    expect(graph.bindings.some(({ entries }) => entries?.includes("unrelated"))).toBe(false);
    expect(graph.unknown.some(({ file, reason }) => file === composition && reason === "unresolved-composition-target-ports" &&
      !graph.bindings.some(({ entries }) => entries?.includes("unrelated")))).toBe(false);

    const unknownComposition = write(root, "src/features/orders/composition/unknown-plugin.ts", `
      import type { FastifyPluginAsync as HostPlugin } from "fastify";
      import type { StoreOptions } from "../application/store-options.js";
      import { save } from "../application/save.js";
      declare function dynamicStore(): unknown;
      export const registerUnknown: HostPlugin<StoreOptions> = async (_instance, options) => {
        save(options.repository ?? dynamicStore());
      };
    `);
    const withUnknown = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [port, options, application, adapter, composition, unknownComposition] });
    expect(withUnknown.bindings.find(({ entries }) => entries?.includes("registerUnknown"))).toMatchObject({
      status: "unknown", candidates: [{ kind: "forwarded" }],
    });
  });

  it("recognizes a generic application port despite unrelated invocation and receipt payloads", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/test-runner-port.ts", `
      export interface TestRunnerPort<Invocation, Receipt> {
        discoverTestSuite(invocation: Invocation): Promise<Receipt>;
        runTestSuite(invocation: Invocation): Promise<Receipt>;
      }
    `);
    const application = write(root, "src/features/orders/application/run-suite.ts", `
      import type { TestRunnerPort } from "./ports/test-runner-port.js";
      interface Invocation { suiteId: string; variantId: string }
      interface Receipt { passed: boolean }
      export function runSuite(runner: TestRunnerPort<Invocation, Receipt>, invocation: Invocation) {
        return runner.runTestSuite(invocation);
      }
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/test-runner.ts", `
      import type { TestRunnerPort } from "../../application/ports/test-runner-port.js";
      interface Invocation { suiteId: string; variantId: string }
      interface Receipt { passed: boolean }
      export function createTestRunner(): TestRunnerPort<Invocation, Receipt> {
        return { discoverTestSuite: async () => ({ passed: true }), runTestSuite: async () => ({ passed: true }) };
      }
    `);
    const composition = write(root, "src/features/orders/composition/run-suite.ts", `
      import { runSuite } from "../application/run-suite.js";
      import { createTestRunner } from "../infrastructure/adapters/test-runner.js";
      export function run() { return runSuite(createTestRunner(), { suiteId: "unit", variantId: "node" }); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [port, application, adapter, composition] });
    const runnerId = graph.portContracts.find(({ name }) => name === "TestRunnerPort")?.id;
    expect(runnerId).toBeDefined();
    expect(graph.uses).toContainEqual(expect.objectContaining({ port: runnerId, kind: "invocation", context: "production", status: "observed" }));
    expect(graph.bindings.find(({ entries }) => entries?.includes("run"))).toMatchObject({
      status: "bound", ports: [runnerId], candidates: [{ kind: "adapter", symbolId: expect.stringContaining("#createTestRunner") }],
    });
    expect(graph.unknown.some(({ reason }) => reason === "unresolved-application-port-use" ||
      reason === "unresolved-composition-target-ports")).toBe(false);
  });

  it("traces dependency fields through resolved interface bases", () => {
    const root = repository();
    const base = "src/features/orders";
    const ports = write(root, `${base}/application/ports/order-port.ts`, `
      export interface OrderStore { save(): void }
      export interface AuditPort { record(): void }
    `);
    const hosts = write(root, `${base}/application/hosts.ts`, `
      import type { AuditPort } from "./ports/order-port.js";
      export interface Host { notify(): void }
      export interface AuditedHost extends Host { audit: AuditPort }
      export interface GenericHost<T> extends Host { audit: T }
    `);
    const operations = write(root, `${base}/application/save-order.ts`, `
      import type { AuditedHost, GenericHost } from "./hosts.js";
      import type { AuditPort, OrderStore } from "./ports/order-port.js";
      interface Dependencies extends AuditedHost { backend: OrderStore }
      interface GenericBase extends GenericHost<AuditPort> { backend: OrderStore }
      interface DuplicateField extends AuditedHost { audit: AuditPort; backend: OrderStore }
      interface UnresolvedBase extends MissingHost { backend: OrderStore }
      export function saveOrder({ backend }: Dependencies) { backend.save(); }
      export function withGenericBase({ backend }: GenericBase) { backend.save(); }
      export function withDuplicateField({ backend }: DuplicateField) { backend.save(); }
      export function withUnresolvedBase({ backend }: UnresolvedBase) { backend.save(); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/order-adapter.ts`, `
      import type { OrderStore } from "../../application/ports/order-port.js";
      export function createOrderStore(): OrderStore { return { save() {} }; }
    `);
    const composition = write(root, `${base}/composition/setup.ts`, `
      import type { AuditedHost } from "../application/hosts.js";
      import type { OrderStore } from "../application/ports/order-port.js";
      import { saveOrder, withGenericBase, withDuplicateField, withUnresolvedBase } from "../application/save-order.js";
      import { createOrderStore } from "../infrastructure/adapters/order-adapter.js";
      interface Options extends AuditedHost { backend?: OrderStore }
      export function wire(options: Options) {
        const backend = options.backend ?? createOrderStore();
        return saveOrder({ ...options, backend, audit: options.audit });
      }
      export function override(options: Options, extra: Partial<Options>) {
        return saveOrder({ notify: options.notify, backend: createOrderStore(), audit: options.audit, ...extra });
      }
      export function omit(options: Options) {
        return saveOrder({ notify: options.notify, backend: createOrderStore() });
      }
      export function generic(options: Options) {
        return withGenericBase({ ...options, backend: createOrderStore() });
      }
      export function duplicate(options: Options) {
        return withDuplicateField({ ...options, backend: createOrderStore() });
      }
      export function unresolved(options: Options) {
        return withUnresolvedBase({ ...options, backend: createOrderStore() });
      }
    `);
    const graph = collectPortAdapterFacts({
      root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [ports, hosts, operations, adapter, composition],
    });

    const binding = (entry: string, field: string) => graph.bindings.find(({ entries, dependency }) =>
      entries?.includes(entry) && field === dependency);
    expect(binding("wire", "backend")).toMatchObject({
      status: "bound", candidates: [
        { kind: "forwarded", symbolId: expect.stringMatching(/#OrderStore$/) },
        { kind: "adapter", symbolId: expect.stringMatching(/#createOrderStore$/) },
      ],
    });
    expect(binding("wire", "audit")).toMatchObject({
      status: "bound", candidates: [{ kind: "forwarded", symbolId: expect.stringMatching(/#AuditPort$/) }],
    });
    expect(binding("override", "backend")).toMatchObject({ status: "unknown", candidates: [] });
    expect(binding("omit", "audit")).toMatchObject({ status: "missing" });
    for (const entry of ["generic", "duplicate", "unresolved"]) {
      expect(graph.unknown).toContainEqual(expect.objectContaining({
        entries: [entry], reason: "unresolved-composition-target-ports",
      }));
      expect(graph.bindings.filter(({ entries }) => entries?.includes(entry))).toEqual([]);
    }
  });

  it("recognizes direct TanStack Query mutation bindings in a user-named composition file", () => {
    const root = repository();
    const application = write(root, "src/features/orders/application/change-order.ts", `
      export function changeOrderStatus(status: string) { return status; }
    `);
    const component = write(root, "src/features/orders/composition/order-controls.tsx", `
      import { useMutation as useChangeOrder } from "@tanstack/react-query";
      import { changeOrderStatus } from "../application/change-order.js";
      export function OrdersFeature() {
        return useChangeOrder({ mutationFn: (status: string) => changeOrderStatus(status) });
      }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [queryFeatureReference("orders")],
      files: [application, component],
    });
    const componentSymbol = graph.symbols.find((symbol) => symbol.name === "OrdersFeature");

    expect(componentSymbol?.responsibilities).toEqual(expect.arrayContaining(["composition", "inbound-adapter"]));
    expect(graph.relations.some((relation) => relation.kind === "binding" &&
      relation.source === componentSymbol?.id && relation.target.endsWith("#changeOrderStatus") &&
      relation.provenance === "direct-query-mutation-binding")).toBe(true);
  });

  it("does not classify a shadowed Query hook call as an inbound binding", () => {
    const root = repository();
    const application = write(root, "src/features/orders/application/change-order.ts", `
      export function changeOrderStatus(status: string) { return status; }
    `);
    const component = write(root, "src/features/orders/composition/_orders-feature.example.tsx", `
      import { useMutation as useChangeOrder } from "@tanstack/react-query";
      import { changeOrderStatus } from "../application/change-order.js";
      export function OrdersFeature(useChangeOrder: (options: unknown) => unknown) {
        return useChangeOrder({ mutationFn: (status: string) => changeOrderStatus(status) });
      }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [queryFeatureReference("orders")],
      files: [application, component],
    });
    const componentSymbol = graph.symbols.find((symbol) => symbol.name === "OrdersFeature");

    expect(componentSymbol?.responsibilities).toEqual(["composition"]);
    expect(graph.relations.some((relation) => relation.kind === "binding" && relation.source === componentSymbol?.id)).toBe(false);
  });

  it("does not classify ordinary composition calls as inbound bindings", () => {
    const root = repository();
    const application = write(root, "src/features/orders/application/change-order.ts", `
      export function changeOrderStatus(status: string) { return status; }
    `);
    const composition = write(root, "src/features/orders/composition/create-orders.ts", `
      import { changeOrderStatus } from "../application/change-order.js";
      export function createOrders() { return changeOrderStatus("pending"); }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [queryFeatureReference("orders")],
      files: [application, composition],
    });
    const compositionSymbol = graph.symbols.find((symbol) => symbol.name === "createOrders");

    expect(compositionSymbol?.responsibilities).toEqual(["composition"]);
    expect(graph.relations.some((relation) => relation.kind === "binding" && relation.source === compositionSymbol?.id)).toBe(false);
  });

  it("keeps wrapped, reassigned, and shadowed composition values unknown", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    const application = write(root, "src/features/orders/application/place-order.ts", `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(dependencies: { order: OrderPort }) { return dependencies.order.load(); }
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory-order.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export function createMemoryOrder(): OrderPort { return { load: () => "order" }; }
    `);
    const composition = write(root, "src/features/orders/composition/create-orders.ts", `
      import { placeOrder } from "../application/place-order.js";
      import { createMemoryOrder } from "../infrastructure/adapters/memory-order.js";
      export function wrapped() { return placeOrder(wrap(createMemoryOrder())); }
      export function reassigned() {
        let order = createMemoryOrder();
        order = getReplacement();
        return placeOrder({ order });
      }
      export function shadowed(placeOrder) { return placeOrder({ order: createMemoryOrder() }); }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: references("orders") }],
      files: [port, application, adapter, composition],
    });

    expect(graph.relations.some((relation) => relation.provenance.startsWith("passes-adapter:"))).toBe(false);
    expect(graph.relations.filter((relation) => relation.kind === "composition" && relation.provenance === "direct-application-factory-call")).toHaveLength(2);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding")).toBe(true);
  });

  it("does not prove composition through loop shadows or destructuring reassignment", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    const application = write(root, "src/features/orders/application/place-order.ts", `
      import type { OrderPort } from "./ports/order-port.js";
      export function placeOrder(dependencies: { order: OrderPort }) { return dependencies.order.load(); }
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory-order.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export function createMemoryOrder(): OrderPort { return { load: () => "order" }; }
    `);
    const composition = write(root, "src/features/orders/composition/create-orders.ts", `
      import { placeOrder } from "../application/place-order.js";
      import { createMemoryOrder } from "../infrastructure/adapters/memory-order.js";
      for (const placeOrder of [() => {}]) placeOrder({ order: createMemoryOrder() });
      for (const createMemoryOrder in {}) placeOrder({ order: createMemoryOrder() });
      for (let createMemoryOrder = () => {}; false; createMemoryOrder()) placeOrder({ order: createMemoryOrder() });
      const sharedOrder = createMemoryOrder();
      function parameterShadow(sharedOrder) { placeOrder({ order: sharedOrder }); }
      for (const sharedOrder of []) placeOrder({ order: sharedOrder });
      function reassigned() {
        let order = createMemoryOrder();
        ({ order } = getReplacement());
        placeOrder({ order });
      }
      function arrayReassigned() {
        let order = createMemoryOrder();
        [order] = [getReplacement()];
        placeOrder({ order });
      }
      function incremented() {
        let order = createMemoryOrder();
        order++;
        placeOrder({ order });
      }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, application, adapter, composition],
    });

    expect(graph.relations.some((relation) => relation.provenance.startsWith("passes-adapter:"))).toBe(false);
    expect(graph.relations.filter((relation) => relation.provenance === "direct-application-factory-call")).toHaveLength(7);
    expect(graph.relations.some((relation) => relation.provenance === "direct-adapter-factory-call" && relation.location.line === 4)).toBe(true);
    expect(graph.relations.some((relation) => relation.provenance === "direct-adapter-factory-call" && relation.location.line === 5)).toBe(false);
    expect(graph.unknown.some((entry) => entry.reason === "shadowed-composition-call")).toBe(true);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding")).toBe(true);
  });

  it("keeps nested import-type qualifiers unknown instead of matching their final name", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): string }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/nested.ts", `
      export const createNested: import("../../application/ports/order-port.js").Other.OrderPort = { load: () => "" };
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, adapter],
    });

    expect(graph.adapterPoints[0]?.status).toBe("unknown");
    expect(graph.adapterPoints[0]?.ports).toEqual([]);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-import-type")).toBe(true);
  });

  it("recognizes declared port operations and leaves arbitrary adapter members unknown", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { run(): void }`);
    const application = write(root, "src/features/orders/application/run-order.ts", `
      import type { OrderPort } from "./ports/order-port.js";
      export function runOrder(input: { operation: OrderPort["run"] }) {}
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory.ts", `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export const createMemoryOrder = (): OrderPort & { metadata: string } => ({ run() {}, metadata: "memory" });
    `);
    const composition = write(root, "src/features/orders/composition/run-order.ts", `
      import { runOrder } from "../application/run-order.js";
      import { createMemoryOrder } from "../infrastructure/adapters/memory.js";
      export function validOperation() { return runOrder({ operation: createMemoryOrder().run }); }
      export function invalidMember() { return runOrder({ operation: createMemoryOrder().metadata }); }
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, application, adapter, composition],
    });

    const passes = graph.relations.filter((relation) => relation.provenance.startsWith("passes-adapter:"));
    expect(passes).toHaveLength(1);
    expect(passes[0].location.line).toBe(4);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-or-dynamic-composition-binding" && entry.line === 5)).toBe(true);
  });

  it("recognizes exported JavaScript JSDoc ports and leaves default adapter exports unknown", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.js", `
      /** @typedef {{ load(): void }} OrderPort */
      export { OrderPort };
    `);
    const moduleScopedPort = write(root, "src/features/orders/application/ports/audit-port.js", `
      /** @typedef {{ write(event: string): void }} AuditPort */
      export {};
    `);
    const application = write(root, "src/features/orders/application/run-order.js", `
      /** @param {import("./ports/order-port.js").OrderPort} orderPort */
      export function runOrder(orderPort) {}
    `);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/memory.js", `
      /** @type {import("../../application/ports/order-port.js").OrderPort} */
      export const createMemoryOrder = () => ({ load() {} });
      /** @type {import("../../application/ports/audit-port.js").AuditPort} */
      export const createAuditOrder = () => ({ write() {} });
      const createDefaultOrder = () => ({ load() {} });
      export { createDefaultOrder as default };
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [port, moduleScopedPort, application, adapter],
    });

    expect(graph.symbols.some((symbol) => symbol.name === "OrderPort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.symbols.some((symbol) => symbol.name === "AuditPort" && symbol.responsibilities.includes("outbound-port"))).toBe(true);
    expect(graph.adapterPoints.find((point) => point.name === "createMemoryOrder")?.status).toBe("declared");
    expect(graph.adapterPoints.find((point) => point.name === "createAuditOrder")?.status).toBe("declared");
    expect(graph.relations.some((relation) => relation.kind === "use" && relation.provenance === "typed-application-parameter")).toBe(true);
    expect(graph.adapterPoints.some((point) => point.name === "default")).toBe(false);
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-default-adapter-export")).toBe(true);
  });

  it("supports JSDoc port declarations from import types and preserves unsupported wrappers as unknown", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `export interface OrderPort { load(): void }`);
    const adapter = write(root, "src/features/orders/infrastructure/adapters/order-adapter.js", `
      /** @type {import("../../application/ports/order-port.js").OrderPort} */
      export const createOrderAdapter = () => ({ load() {} });
      /** @returns {import("../../application/ports/order-port.js").OrderPort} */
      export function createWithReturn() { return { load() {} }; }
      /** @typedef {import("../../application/ports/order-port.js").OrderPort} OrderPort */
      /** @type {OrderPort} */
      export const createWithTypedef = () => ({ load() {} });
      export const wrapped = wrap(createOrderAdapter());
    `);
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ profile: "feature-layered", version: 2, nodes: references("orders") }],
      files: [port, adapter],
    });

    expect(graph.adapterPoints.find((point) => point.name === "createOrderAdapter")?.status).toBe("declared");
    expect(graph.adapterPoints.find((point) => point.name === "createWithReturn")?.status).toBe("declared");
    expect(graph.adapterPoints.find((point) => point.name === "createWithTypedef")?.status).toBe("declared");
    expect(graph.unknown.some((entry) => entry.reason === "unsupported-adapter-wrapper")).toBe(true);
    expect(graph.adapterPoints.some((point) => point.name === "wrapped")).toBe(false);
  });

  it("throws on parser failures and accepts lintText source overrides", () => {
    const root = repository();
    const filename = path.join(root, "src/features/orders/infrastructure/adapters/broken.ts");
    expect(() => collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [filename],
      sources: new Map([[filename, "export function broken( { "]]),
    })).toThrow(/Unable to parse/);

    const lintFile = path.join(root, "src/features/orders/infrastructure/adapters/lint.ts");
    const graph = collectPortAdapterFacts({
      root,
      settings: settings(root),
      references: [{ nodes: references("orders") }],
      files: [lintFile],
      sources: new Map([[lintFile, "export function linted() {}"]]),
    });
    expect(graph.adapterPoints[0]).toMatchObject({ name: "linted", status: "missing" });
  });

  it("distinguishes operational port contracts from type-only declarations and records test versus production use", () => {
    const root = repository();
    const port = write(root, "src/features/orders/application/ports/order-port.ts", `
      export interface OrderPort { load(id: string): Promise<string> }
      export interface OrderDto { id: string; label: string }
      export type OrderLookup = (id: string) => Promise<string>;
      export interface UnusedPort { dispose(): void }
    `);
    write(root, "src/features/orders/application/ports/.gitkeep", "");
    const production = write(root, "src/features/orders/application/load-order.ts", `
      import type { OrderPort } from "./ports/order-port.js";
      export function loadOrder(port: OrderPort, id: string) { return port.load(id); }
    `);
    const testOnly = write(root, "src/features/orders/application/tests/load-order.test.ts", `
      import type { OrderPort } from "../ports/order-port.js";
      export function testLoadOrder(port: OrderPort, id: string) { return port.load(id); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }],
      files: [port, production, testOnly] });

    expect(graph.portContracts).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "OrderPort", status: "operational", operations: ["load"] }),
      expect.objectContaining({ name: "OrderDto", status: "type-only", operations: [] }),
      expect.objectContaining({ name: "OrderLookup", status: "operational", operations: ["<call>"] }),
      expect.objectContaining({ name: "UnusedPort", status: "operational", operations: ["dispose"] }),
    ]));
    const usages = graph.uses?.filter(({ port: id }) => id.endsWith("#OrderPort"));
    expect(usages).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "type", context: "production", status: "observed" }),
      expect.objectContaining({ kind: "invocation", context: "production", status: "observed" }),
      expect.objectContaining({ kind: "type", context: "test", status: "observed" }),
      expect.objectContaining({ kind: "invocation", context: "test", status: "observed" }),
    ]));
    expect(graph.uses?.some(({ port: id }) => id.endsWith("#OrderDto"))).toBe(false);
    expect(graph.uses?.some(({ port: id }) => id.endsWith("#UnusedPort"))).toBe(false);
  });

  it("distinguishes importing an adapter factory from invoking it to bind an operational port", () => {
    const root = repository();
    const base = "src/features/orders";
    const port = write(root, `${base}/application/ports/order-port.ts`,
      "export interface OrderPort { load(id: string): Promise<string> }\n");
    const operation = write(root, `${base}/application/load-order.ts`, `
      import type { OrderPort } from "./ports/order-port.js";
      export function loadOrder(port: OrderPort, id: string) { return port.load(id); }
    `);
    const adapter = write(root, `${base}/infrastructure/adapters/order-adapter.ts`, `
      import type { OrderPort } from "../../application/ports/order-port.js";
      export function createOrderAdapter(): OrderPort { return { async load(id) { return id; } }; }
    `);
    const composition = write(root, `${base}/composition/setup.ts`, `
      import { createOrderAdapter } from "../infrastructure/adapters/order-adapter.js";
      import { loadOrder } from "../application/load-order.js";
      export function setupOrders() { return loadOrder(undefined as never, "1"); }
    `);
    const inputs = [port, operation, adapter, composition];
    const importedOnly = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }], files: inputs });
    const adapterImportUses = importedOnly.uses?.filter(({ candidateSymbol }) => candidateSymbol?.endsWith("#createOrderAdapter"));
    expect(adapterImportUses).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "import", context: "production", status: "observed",
        site: expect.objectContaining({ file: `${base}/composition/setup.ts`, line: 2 }) }),
    ]));
    expect(adapterImportUses?.some(({ kind }) => kind === "invocation")).toBe(false);

    write(root, `${base}/composition/setup.ts`, `
      import { createOrderAdapter } from "../infrastructure/adapters/order-adapter.js";
      import { loadOrder } from "../application/load-order.js";
      export function setupOrders() { return loadOrder(createOrderAdapter(), "1"); }
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }], files: inputs });
    const portId = graph.portContracts?.find(({ name }) => name === "OrderPort")?.id;
    expect(portId).toBeDefined();
    expect(graph.adapterPoints.find(({ name }) => name === "createOrderAdapter")?.status).toBe("declared");
    expect(graph.bindings).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: "bound", ports: [portId] }),
    ]));
    expect(graph.uses).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "import", candidateSymbol: expect.stringContaining("#createOrderAdapter"), port: portId }),
      expect.objectContaining({ kind: "invocation", candidateSymbol: expect.stringContaining("#createOrderAdapter"), port: portId }),
    ]));
  });

  it("preserves and deduplicates optional port facts while merging owner graphs", () => {
    const graph = { ...collectPortAdapterFacts({ references: [{ nodes: references("orders") }], files: [] }), boundaries: [] };
    const contract = { id: "orders::ports#OrderPort", owner: "orders", file: "ports/order-port.ts", name: "OrderPort",
      direction: "out" as const, location: { file: "ports/order-port.ts", line: 1, column: 1 }, status: "operational" as const, operations: ["load"] };
    const use = { owner: "orders", port: contract.id, sourceSymbol: "orders::app#loadOrder", site: { file: "app/load.ts", line: 4, column: 3 },
      kind: "invocation" as const, context: "production" as const, status: "observed" as const };
    const merged = mergePortGraphs([graph, { ...graph, portContracts: [contract], uses: [use] }, { ...graph, portContracts: [contract], uses: [use] }]);
    expect(merged.portContracts).toEqual([contract]);
    expect(merged.uses).toEqual([use]);
  });

  it("ignores non-source data files instead of parsing them as TypeScript", () => {
    const root = repository();
    const data = write(root, "src/features/orders/infrastructure/generation/seed-templates.json", "{ invalid JSON data");
    const source = write(root, "src/features/orders/infrastructure/adapters/orders.ts", `
      import templates from "../generation/seed-templates.json" with { type: "json" };
      export const createOrders = () => ({ load() { return templates; } });
    `);
    const graph = collectPortAdapterFacts({ root, settings: settings(root), references: [{ nodes: references("orders") }], files: [data, source] });
    expect(graph.symbols.some(({ name }) => name === "createOrders")).toBe(true);
    expect(graph.unknown.some(({ reason }) => reason === "source-file-unavailable" || reason.includes("Unable to parse"))).toBe(false);
    expect(graph.symbols.some(({ file }) => file.endsWith("seed-templates.json")),
      "JSON module data remains outside the TypeScript symbol collector").toBe(false);
  });
});
