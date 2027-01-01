import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { getDisabledHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { evaluateServerStorage } from "#src/features/architecture/domain/server-storage-contract.js";
import { collectServerStorageFacts } from "#src/features/repository/composition/operations/typescript-observations.js";

const temporaryRoots: string[] = [];

function fixture(content: string, buildApp = [
  'import { createMemoryNotesRepository } from "../../modules/notes/index.ts";',
  "export function buildApp(options = {}) {",
  "  const repository = options.repository ?? createMemoryNotesRepository();",
  "  return repository;",
  "}",
].join("\n"), composition = "repository.ts") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-storage-facts-"));
  temporaryRoots.push(root);
  const file = `apps/api/src/modules/notes/composition/${composition}`;
  const absolute = path.join(root, file);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  const applicationFile = "apps/api/src/app/assembly/build-app.ts";
  const applicationAbsolute = path.join(root, applicationFile);
  fs.mkdirSync(path.dirname(applicationAbsolute), { recursive: true });
  fs.writeFileSync(applicationAbsolute, buildApp);
  const unit = { id: "notes", path: "apps/api/src/modules/notes", owner: { kind: "business-unit", applicationId: "api", unitId: "notes" } };
  const application = { id: "api", root: "apps/api", units: [unit], architecture: {
    ...createServerArchitecture(),
    fastify: {
      version: 1 as const, registration: "explicit" as const, options: getDisabledHttpRuntimeOptions(),
      entry: { file: "src/app/assembly/build-app.ts", export: "buildApp" }, modules: {}, autoloadEntries: [], routes: [],
    },
    modules: { notes: { portsAndAdapters: true, storage: "memory" as const } },
  } };
  const facts = collectServerStorageFacts({ root, files: [file, applicationFile], application });
  return { application, facts, file };
}

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("bounded server storage facts", () => {
  it("recognizes only direct returned custom adapter bindings", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-storage-custom-"));
    temporaryRoots.push(root);
    const unit = { id: "orders", path: "apps/api/src/modules/orders" };
    const composition = `${unit.path}/composition/store.ts`;
    const adapter = `${unit.path}/infrastructure/adapters/postgres.ts`;
    for (const file of [composition, adapter]) fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, adapter), "export function createStore() { return {}; }");
    const write = (body: string) => fs.writeFileSync(path.join(root, composition),
      `import { createStore as postgres } from "../infrastructure/adapters/postgres.ts";\nexport function bindStore() { ${body} }`);
    const architecture = createServerArchitecture({ units: ["orders"], modules: { orders: {
      storage: "postgres", storageBinding: { composition: { file: "composition/store.ts", export: "bindStore" },
        adapters: { postgres: { file: "infrastructure/adapters/postgres.ts", export: "createStore" } } },
    } } });
    const application = { id: "api", root: "apps/api", units: [unit], architecture };
    const collect = () => collectServerStorageFacts({ root, files: [composition, adapter], application });
    write("return postgres();");
    expect(collect().facts).toMatchObject([{ declared: "postgres", observed: "postgres" }]);
    const mismatched = { ...application, architecture: { ...architecture, modules: { orders: { ...architecture.modules.orders, storage: "memory" as const } } } };
    expect(evaluateServerStorage({ application: mismatched, facts: collectServerStorageFacts({ root, files: [composition, adapter], application: mismatched }) }).findings).toHaveLength(1);
    for (const body of ["postgres(); return other();", "return flag ? postgres() : other();", "return options.store;", "return postgres?.();", "if (flag) return postgres(); return other();"]) {
      write(body);
      expect(collect().unknown).toHaveLength(1);
    }
    write("return postgres();");
    expect(collectServerStorageFacts({ root, files: [composition], application }).unknown).toHaveLength(1);
    const valid = fs.readFileSync(path.join(root, composition), "utf8");
    for (const invalid of [
      valid.replace("import {", "import type {"),
      valid.replace("bindStore()", "bindStore({ postgres })"),
      valid.replace("export function", "export default function"),
      valid.replace("export function", "export function*"),
      'import { other as postgres } from "./other.ts";\n' + valid,
    ]) {
      fs.writeFileSync(path.join(root, composition), invalid);
      expect(collect().unknown).toHaveLength(1);
    }
    write("return postgres();");
    for (const declaration of ["export default function", "export function*"]) {
      fs.writeFileSync(path.join(root, adapter), `${declaration} createStore() { return {}; }`);
      expect(collect().unknown).toHaveLength(1);
    }
  });

  it("does not claim evidence for planned storage", () => {
    const architecture = createServerArchitecture({ units: ["orders"], modules: { orders: { plannedStorage: "postgres" } } });
    expect(architecture.modules.orders.plannedStorage).toBe("postgres");
    expect(collectServerStorageFacts({ files: [], application: { id: "api", root: ".", units: [{ id: "orders", path: "src/modules/orders" }], architecture } })).toEqual({ facts: [], unknown: [] });
  });

  it("recognizes the default memory adapter selected inside Notes registration", () => {
    const { application, facts, file } = fixture([
      'import { createMemoryNotesRepository } from "../infrastructure/adapters/in-memory-notes-repository-adapter.ts";',
      "const registerNotesModule = async (app, options) => {",
      "  const repository = options.repository ?? createMemoryNotesRepository();",
      "};",
      "export default registerNotesModule;",
    ].join("\n"), undefined, "fastify-plugin.ts");

    expect(facts.facts).toMatchObject([{ unitId: "notes", declared: "memory", observed: "memory", path: file, line: 3 }]);
    expect(evaluateServerStorage({ application, facts })).toEqual({ findings: [], unknown: [] });
  });

  it("recognizes the default PostgreSQL adapter even with the explicit memory override", () => {
    const { application, facts, file } = fixture([
      'import { createMemoryNotesRepository } from "../infrastructure/adapters/in-memory-notes-repository-adapter.ts";',
      'import { createPostgresNotesRepository as createPostgresAdapter } from "../infrastructure/adapters/postgres-notes-repository-adapter.ts";',
      "const registerNotesModule = async (app, options) => {",
      "  const repository = options.repository ?? (() => {",
      '    if (options.storage === "memory") return createMemoryNotesRepository();',
      "    const databaseUrl = options.databaseUrl;",
      "    return createPostgresAdapter({ connectionString: databaseUrl });",
      "  })();",
      "};",
      "export default registerNotesModule;",
    ].join("\n"), undefined, "fastify-plugin.ts");
    const evaluation = evaluateServerStorage({ application, facts });

    expect(facts.facts).toMatchObject([{ unitId: "notes", declared: "memory", observed: "postgres", path: file, line: 7 }]);
    expect(evaluation.findings).toMatchObject([{ ruleId: "SERVER-003", path: file }]);
    expect(evaluation.unknown).toEqual([]);
  });

  it("keeps a custom adapter selected in Notes registration unknown", () => {
    const { application, facts } = fixture([
      'import { createMemoryNotesRepository } from "@example/database";',
      "const registerNotesModule = async (app, options) => {",
      "  const repository = options.repository ?? createMemoryNotesRepository();",
      "};",
      "export default registerNotesModule;",
    ].join("\n"), undefined, "fastify-plugin.ts");

    expect(facts.facts).toEqual([]);
    expect(evaluateServerStorage({ application, facts }).unknown).toMatchObject([{ ruleId: "SERVER-003", unitId: "notes" }]);
  });

  it("does not mistake a custom storage branch for the generated PostgreSQL default", () => {
    const { application, facts } = fixture([
      'import { createMemoryNotesRepository } from "../infrastructure/adapters/in-memory-notes-repository-adapter.ts";',
      'import { createPostgresNotesRepository } from "../infrastructure/adapters/postgres-notes-repository-adapter.ts";',
      "const registerNotesModule = async (app, options) => {",
      "  const repository = options.repository ?? (() => {",
      '    if (options.storage !== "postgres") return createMemoryNotesRepository();',
      "    const databaseUrl = options.databaseUrl;",
      "    return createPostgresNotesRepository({ connectionString: databaseUrl });",
      "  })();",
      "};",
      "export default registerNotesModule;",
    ].join("\n"), undefined, "fastify-plugin.ts");

    expect(facts.facts).toEqual([]);
    expect(evaluateServerStorage({ application, facts }).unknown).toMatchObject([{ ruleId: "SERVER-003", unitId: "notes" }]);
  });

  it("recognizes the generated Notes memory repository wrapper", () => {
    const { application, facts } = fixture([
      'import { createMemoryNotesRepository as createMemoryAdapter } from "../infrastructure/adapters/in-memory-notes-repository.ts";',
      "",
      "interface MemoryNotesRepositoryOptions { beforeCommit?: () => void; }",
      "export function createMemoryNotesRepository(options: MemoryNotesRepositoryOptions = {}) {",
      "  return createMemoryAdapter(options);",
      "}",
    ].join("\n"));

    expect(facts.facts).toMatchObject([{ unitId: "notes", declared: "memory", observed: "memory" }]);
    expect(evaluateServerStorage({ application, facts })).toEqual({ findings: [], unknown: [] });
  });

  it("reports a recognized PostgreSQL repository when memory is declared", () => {
    const { application, facts } = fixture([
      'import { createMemoryNotesRepository as createMemoryAdapter } from "../infrastructure/adapters/in-memory-notes-repository.ts";',
      'import { createPostgresNotesRepository as createPostgresAdapter } from "../infrastructure/adapters/postgres-notes-repository.ts";',
      "export function createMemoryNotesRepository(options = {}) { return createMemoryAdapter(options); }",
      "export function createPostgresNotesRepository(options) { return createPostgresAdapter(options); }",
    ].join("\n"), [
      'import { createPostgresNotesRepository } from "../../modules/notes/index.ts";',
      "export function buildApp(options = {}) {",
      "  const repository = options.repository ?? (() => {",
      "    const databaseUrl = process.env.DATABASE_URL;",
      "    return createPostgresNotesRepository({ connectionString: databaseUrl });",
      "  })();",
      "  return repository;",
      "}",
    ].join("\n"));
    const evaluation = evaluateServerStorage({ application, facts });

    expect(facts.facts).toMatchObject([{ unitId: "notes", declared: "memory", observed: "postgres" }]);
    expect(evaluation.findings).toMatchObject([{ ruleId: "SERVER-003", path: expect.stringContaining("build-app.ts") }]);
    expect(evaluation.unknown).toEqual([]);
  });

  it("keeps custom or unresolved repository bindings unknown", () => {
    const { application, facts } = fixture([
      'import { createDatabaseAdapter } from "@example/database";',
      "export function createMemoryNotesRepository(options = {}) { return createDatabaseAdapter(options); }",
    ].join("\n"), [
      'import { createMemoryNotesRepository } from "../../modules/notes/index.ts";',
      'import { createDatabaseRepository } from "@example/database";',
      "export function buildApp(options = {}) {",
      "  const repository = options.repository ?? createDatabaseRepository();",
      "  return repository;",
      "}",
    ].join("\n"));
    const evaluation = evaluateServerStorage({ application, facts });

    expect(facts.facts).toEqual([]);
    expect(evaluation.findings).toEqual([]);
    expect(evaluation.unknown).toMatchObject([{ ruleId: "SERVER-003", unitId: "notes" }]);
  });

  it("recognizes the generated Inventory in-memory adapter binding", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-storage-inventory-"));
    temporaryRoots.push(root);
    const file = "apps/api/src/modules/inventory/composition/fastify-plugin.ts";
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, [
      'import { createInMemoryStockAdapter } from "../infrastructure/adapters/in-memory-stock.ts";',
      'import { createStockReservationUseCase } from "../application/stock-reservation.ts";',
      'import { stockAvailabilityPlugin } from "../presentation/http/stock-availability.ts";',
      'import { stockReservationPlugin } from "../presentation/http/stock-reservation.ts";',
      "export default async function registerInventoryModule(app) {",
      "  const stock = createInMemoryStockAdapter(initialStock);",
      "  const reserve = createStockReservationUseCase(stock);",
      "  await app.register(stockAvailabilityPlugin, { readStock: (sku) => stock.getAvailableStock(sku) });",
      "  await app.register(stockReservationPlugin, { reserve });",
      "}",
    ].join("\n"));
    const unit = { id: "inventory", path: "apps/api/src/modules/inventory", owner: { kind: "business-unit", applicationId: "api", unitId: "inventory" } };
    const application = { id: "api", root: "apps/api", units: [unit], architecture: {
      ...createServerArchitecture(),
      modules: { inventory: { portsAndAdapters: true, storage: "memory" as const } },
    } };
    const facts = collectServerStorageFacts({ root, files: [file], application });

    expect(facts.facts).toMatchObject([{ unitId: "inventory", declared: "memory", observed: "memory" }]);
    expect(facts.unknown).toEqual([]);
  });

  it("does not infer Inventory storage from adapter calls in a nested or unrelated branch", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-storage-inventory-"));
    temporaryRoots.push(root);
    const file = "apps/api/src/modules/inventory/composition/fastify-plugin.ts";
    const absolute = path.join(root, file);
    fs.mkdirSync(path.dirname(absolute), { recursive: true });
    fs.writeFileSync(absolute, [
      'import { createInMemoryStockAdapter } from "../infrastructure/adapters/in-memory-stock.ts";',
      'import { createStockReservationUseCase } from "../application/stock-reservation.ts";',
      "export default async function registerInventoryModule() {",
      "  if (featureEnabled) {",
      "    const stock = createInMemoryStockAdapter(initialStock);",
      "    const reserve = createStockReservationUseCase(stock);",
      "  }",
      "}",
    ].join("\n"));
    const unit = { id: "inventory", path: "apps/api/src/modules/inventory", owner: { kind: "business-unit", applicationId: "api", unitId: "inventory" } };
    const application = { id: "api", root: "apps/api", units: [unit], architecture: {
      ...createServerArchitecture(),
      modules: { inventory: { portsAndAdapters: true, storage: "memory" as const } },
    } };
    const facts = collectServerStorageFacts({ root, files: [file], application });

    expect(facts.facts).toEqual([]);
    expect(facts.unknown).toMatchObject([{ ruleId: "SERVER-003", unitId: "inventory" }]);
  });
});
