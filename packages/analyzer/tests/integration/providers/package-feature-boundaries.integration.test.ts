/*
 * @scenario-id monoatlas-analyzer-providers-package-feature-boundaries
 * @targets package:analyzer
 * @scenario Resolve a package's feature imports and inspect its declared entry files.
 * @flow Write TypeScript sources → observe local imports and named exports → evaluate package boundaries.
 * @expect Local definitions and public entries pass. Empty entries, cross-owner forwarding and private imports fail.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { getRepositoryModelReference, inspectRepositoryModelReference } from "#src/features/architecture/composition/repository-model.js";
import { authorRepositoryConfiguration } from "#src/features/architecture/domain/owner-architecture-config.js";
import { readRepositoryConfiguration } from "#src/features/architecture/domain/repository-model.js";
import { evaluateWorkspaceGraph } from "#src/features/architecture/domain/workspace-graph.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeWorkspaceImports } from "#src/features/repository/workspace.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

type Inventory = Parameters<typeof observeWorkspaceImports>[0]["inventory"];

it("recognizes feature APIs, type-only private imports and cross-owner re-exports in a TypeScript package", () => {
  const root = mkdtempSync(join(tmpdir(), "monoatlas-package-features-"));
  const owner = { kind: "package", packageId: "core", workspaceId: "core" } as const;
  const feature = { portsAndAdapters: false, portsAndAdaptersLayout: null };
  const manifest = { name: "@example/core", type: "module" };
  const inventory: Inventory = {
    apiVersion: "monoatlas.workspace-inventory/v1", root, manager: { name: "npm", declaration: null, lockfiles: [] },
    excluded: [], issues: [], files: [],
    nodes: [{ id: "core", workspaceId: "core", root: ".", managed: true, owner, manifest, manifestPath: "package.json",
      packagePolicy: {
        enabled: true, layout: "feature-layered", enforcePublicImports: true, allowedDependencies: null,
        layers: { application: "src/{feature}/use", domain: "src/{feature}/domain", infrastructure: "src/{feature}/infra",
          composition: "src/{feature}/wire", ui: "src/{feature}/ui" },
        features: { orders: feature, payments: { ...feature, publicEntries: ["types.ts"] } },
        sourceEntrypoints: ["index.ts"],
      } }],
  };
  function write(path: string, text: string) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    const output = join(root, "dist", path.replace(/\.ts$/, ".js"));
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, "export {};");
    if (!inventory.files.some(file => file.path === path)) {
      inventory.files.push({ path, workspaceId: "core", owner, host: "node", testOnly: false, toolingConfig: false });
    }
  }
  function check() {
    const projects = [{ workspaceId: "core", path: join(root, "tsconfig.json"), owner,
      options: { rootDir: root, outDir: join(root, "dist") }, fileNames: inventory.files.map(file => join(root, file.path)) }];
    const graph = observeWorkspaceImports({ root, inventory, projects, resolverContext: createResolverContext() });
    expect(graph.errors).toEqual([]);
    expect(graph.edges.filter(edge => edge.status !== "resolved").map(edge => edge.reason)).toEqual([]);
    return evaluateWorkspaceGraph(graph).map(({ path, ruleId }) => [path, ruleId]);
  }
  try {
    writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
    write("index.ts", 'export { order } from "./src/orders/index.js";');
    write("src/orders/index.ts", 'export { order } from "./use/order.js";');
    write("src/orders/use/order.ts", 'import type { Payment } from "../../payments/types.js"; export const order = (payment: Payment) => payment;');
    write("src/payments/index.ts", "export const valid = true;");
    write("src/payments/types.ts", 'export type { Payment } from "./domain/payment.js";');
    write("src/payments/domain/payment.ts", "export type Payment = number;");
    expect(check()).toEqual([]);

    write("src/payments/infra/db.ts", "export const db = 1; export const cache = 2;");
    write("src/payments/use/pass.ts", 'import { db as local } from "../infra/db.js"; export { local as renamed };');
    write("src/payments/index.ts", 'export { renamed as service } from "./use/pass.js"; export const safe = true;');
    write("src/orders/use/order.ts", 'import { service } from "../../payments/index.js"; export const order = service;');
    expect(check().sort()).toEqual([
      ["src/orders/index.ts", "API-001"],
      ["src/orders/index.ts", "BOUNDARY-008"],
      ["src/orders/use/order.ts", "BOUNDARY-008"],
      ["src/payments/index.ts", "API-001"],
    ]);
    write("src/orders/use/order.ts", 'import { safe } from "../../payments/index.js"; export const order = safe;');
    expect(check()).toEqual([["src/payments/index.ts", "API-001"]]);
    write("src/payments/wire/operation.ts", 'import { db } from "../infra/db.js"; export const service = () => db;');
    write("src/payments/index.ts", 'export { service } from "./wire/operation.js";');
    expect(check()).toEqual([]);
    for (const forward of [
      'import * as store from "../infra/db.js"; export const service = store.db;',
      'import { db } from "../infra/db.js"; const copy = db; export { copy as service };',
      'import { db } from "../infra/db.js"; const a = db; const b = a; export const service = b;',
      'import * as store from "../infra/db.js"; const { db: service } = store; export { service };',
    ]) {
      write("src/payments/wire/operation.ts", forward);
      expect(check()).toEqual([["src/payments/index.ts", "API-001"]]);
    }
    write("src/payments/wire/operation.ts", 'import { db } from "../infra/db.js"; export const service = createService(db);');
    expect(check()).toEqual([]);
    write("src/payments/types.ts", "export {};");
    write("src/orders/use/order.ts", 'import type { Payment } from "../../payments/domain/payment.js";');
    write("src/orders/index.ts", 'export { valid } from "../payments/index.js";');
    expect(check().sort()).toEqual([
      ["src/orders/index.ts", "API-021"],
      ["src/orders/use/order.ts", "BOUNDARY-070"],
      ["src/payments/types.ts", "API-020"],
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it.each([true, false])("projects and checks only configured client and server entries when named exports is %s", namedExports => {
  const declaration = repositoryModelConfig();
  Object.assign(declaration.applications.api, { namedExports });
  Object.assign(declaration.applications.storefront, { namedExports });
  declaration.applications.api.architecture.entries.public = "business.ts";
  declaration.applications.storefront.rules = { "BOUNDARY-007": { enabled: true, severity: "error", exceptions: [], options: { entrypoints: ["business.ts"] } } };
  const authored = authorRepositoryConfiguration(declaration);
  const model = getRepositoryModelReference(authored);
  const root = mkdtempSync(join(tmpdir(), "monoatlas-entry-"));
  const inventory: Inventory = {
    apiVersion: "monoatlas.workspace-inventory/v1", root, manager: { name: "npm", declaration: null, lockfiles: [] },
    excluded: [], issues: [], files: [], nodes: [],
  };
  const expected: string[] = [];
  try {
    for (const app of model.applications) {
      const enabled = ["api", "storefront"].includes(app.id);
      expect(authored.applications[app.id].architecture.decisions["named-exports"]).toBe(enabled ? namedExports : undefined);
      expect(readRepositoryConfiguration(authored).applications[app.id].namedExports).toBe(enabled ? namedExports : undefined);
      const { owner, workspaceId } = app;
      inventory.nodes.push({ id: workspaceId, workspaceId, root: app.root, managed: true, owner, manifest: {}, manifestPath: null, packagePolicy: null });
      for (const name of ["business.ts", "index.ts"]) {
        const path = app.units[0].path + "/" + name;
        const active = enabled && namedExports && name === "business.ts";
        if (active) expected.push(path);
        const rules = inspectRepositoryModelReference(model, path).ruleApplications;
        const entry = name === (enabled ? "business.ts" : "index.ts");
        expect(rules.some(item => item.ruleId === "API-020")).toBe(active);
        expect(rules.some(item => item.ruleId === "API-022" && item.applicability === "applicable")).toBe(true);
        expect(rules.some(item => item.ruleId === "API-023" && item.applicability === "applicable")).toBe(true);
        expect(rules.some(item => item.ruleId === "API-001" && item.applicability === "applicable")).toBe(entry);
        expect(rules.some(item => item.ruleId === "API-005")).toBe(!entry);
        expect(rules.some(item => item.ruleId === "API-024")).toBe(!entry);
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), "export {};");
        inventory.files.push({ path, workspaceId, owner, host: "node", testOnly: false, toolingConfig: false });
      }
    }
    const check = () => evaluateWorkspaceGraph(observeWorkspaceImports({ root, inventory, projects: [],
      config: { model, tooling: declaration.tooling }, resolverContext: createResolverContext() }))
      .filter(({ ruleId }) => ruleId === "API-020").map(item => item.path).sort();
    expect(check()).toEqual(expected.sort());
    for (const path of expected) writeFileSync(join(root, path), "export type Public = string;");
    expect(check()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
