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

import { evaluateWorkspaceGraph } from "#src/features/architecture/domain/workspace-graph.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { observeWorkspaceImports } from "#src/features/repository/workspace.js";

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
        enabled: true, layout: "feature-layered", enforcePublicImports: true, allowedDependencies: null, typeLocality: false,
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
