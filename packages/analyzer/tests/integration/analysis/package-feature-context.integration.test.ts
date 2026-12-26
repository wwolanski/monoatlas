/*
 * @scenario-id monoatlas-analyzer-package-feature-context
 * @targets package:analyzer
 * @scenario Inspect public entries for one declared package feature.
 * @flow Declare two package features → select one domain file → query its agent context.
 * @expect Only the selected feature's index and extra public entry appear in the context.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { packageLayerDefaults } from "#src/features/architecture/index.js";
import { getAgentContext } from "#src/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("returns public entries relative to the repository for the selected package feature", async () => {
  const root = mkdtempSync(join(tmpdir(), "monoatlas-package-context-"));
  function write(file: string, value: string | object) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof value === "string" ? value : JSON.stringify(value));
  }
  try {
    const config = repositoryModelConfig({ apps: [], servers: [], unmanaged: [], packages: [
      { id: "core", workspaceId: "core", root: "packages/core", name: "@example/core", capabilities: ["node"] },
    ] });
    const pkg = config.packages.core;
    const feature = { portsAndAdapters: false, portsAndAdaptersLayout: null };
    pkg.policy = { ...pkg.policy, layout: "feature-layered", layers: packageLayerDefaults(true),
      features: { orders: { ...feature, publicEntries: ["types.ts"] }, users: feature } };
    write(".monoatlas/config.yaml", config);
    write("package.json", { name: "test-context", private: true, workspaces: ["packages/*"] });
    write("packages/core/package.json", { name: pkg.name, type: "module", private: true });
    const base = "packages/core/src/features/orders";
    const target = `${base}/domain/id.ts`;
    write(target, "export type Order = string;");
    write(`${base}/index.ts`, 'export type { Order } from "./domain/id.js";');
    write(`${base}/types.ts`, 'export type { Order } from "./domain/id.js";');
    write("packages/core/src/features/users/index.ts", "export type User = string;");
    const context = await getAgentContext({ root, target });
    if (!("verification" in context)) throw new Error("Expected context for the production file");
    expect(context.verification.applicableRules.some(({ ruleId }) => ruleId === "QUALITY-005")).toBe(true);
    expect(context).toMatchObject({ publicEntries: [
      { source: `${base}/index.ts`, kind: "feature-public-entry" },
      { source: `${base}/types.ts`, kind: "feature-public-entry" },
    ] });
    const testTarget = `${base}/domain/id.test.ts`;
    write(testTarget, "export const example = 1;");
    const testContext = await getAgentContext({ root, target: testTarget });
    if (!("verification" in testContext)) throw new Error("Expected context for the test file");
    expect(testContext.verification.applicableRules.some(({ ruleId }) => ruleId === "QUALITY-005")).toBe(false);
    write(".gitignore", `${target}\n`);
    const excluded = await getAgentContext({ root, target });
    expect(excluded).toMatchObject({ fileSelection: { path: target, visible: false, reason: "gitignore" } });
    expect(excluded.limitations).toEqual(expect.arrayContaining([expect.stringContaining("explicitly queried path is excluded")]));
    const symbol = await getAgentContext({ root, symbol: "Order" });
    expect(symbol.limitations).toEqual(expect.arrayContaining([expect.stringContaining("Symbol lookup is limited to automatically selected source files")]));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
