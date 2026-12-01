/*
 * @scenario-id repoatlas-analyzer-repository-package-contract-facts
 * @targets package:analyzer
 * @scenario validates public CSS separately from JavaScript and declaration entry graphs
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: validates public CSS separately from JavaScript and declaration entry graphs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { evaluateWorkspaceGraph } from "#src/domain/architecture/workspace-graph.js";
import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { observeWorkspaceImports } from "#src/infrastructure/repository/workspace-imports.js";
import { discoverWorkspaceInventory } from "#src/infrastructure/repository/workspace-inventory.js";
import { resolveRepositoryConfig } from "@repoatlas/analyzer/config";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const write = (root, file, source) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
};
const setup = ({ apps = [] } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-package-facts-"));
  roots.push(root);
  const config = repositoryModelConfig({ apps, servers: [], unmanaged: [], packages: [
    { id: "platform", workspaceId: "platform", root: "packages/platform", name: "@shop/platform", capabilities: ["browser", "node"] },
  ] });
  config.packages.platform.contract = { kind: "node", distribution: "publishable", entries: {
    "./browser": { source: "src/browser.js", capabilities: ["browser"], kind: "runtime" },
    "./node": { source: "src/node.js", capabilities: ["node"], kind: "runtime" },
    "./style.css": { source: "src/style.css", capabilities: ["browser"], kind: "asset" },
  } };
  write(root, "package.json", JSON.stringify({ name: "test-root", private: true, workspaces: ["packages/*", "apps/*"] }));
  for (const app of apps) write(root, `${app.root}/package.json`, JSON.stringify({ name: `@shop/${app.id}`, type: "module" }));
  write(root, "packages/platform/package.json", JSON.stringify({ name: "@shop/platform", type: "module", exports: {
    "./browser": { types: "./src/browser.d.ts", default: "./src/browser.js" },
    "./node": { types: "./src/node.d.ts", default: "./src/node.js" },
    "./style.css": "./src/style.css",
  } }));
  write(root, "packages/platform/src/browser.js", "export const label = 'portable';\n");
  write(root, "packages/platform/src/node.js", "export { readFile } from 'node:fs/promises';\n");
  write(root, "packages/platform/src/browser.d.ts", "export declare const label: string;\n");
  write(root, "packages/platform/src/node.d.ts", "export declare const readFile: unknown;\n");
  write(root, "packages/platform/src/style.css", ".label { color: red; }\n");
  const observe = () => {
    const resolved = resolveRepositoryConfig(config, root);
    const inventory = discoverWorkspaceInventory({ root, config: resolved });
    expect(inventory.issues).toEqual([]);
    return observeWorkspaceImports({ root, config: resolved, inventory, projects: [], resolverContext: createResolverContext() });
  };
  return { root, config, observe };
};

describe("package contract observation with the real workspace resolver", () => {
  it("validates public CSS separately from JavaScript and declaration entry graphs", () => {
    const { root, observe } = setup();
    let graph = observe();
    expect(graph.errors).toEqual([]);
    expect(graph.prerequisites).toEqual([]);
    expect(graph.packageContractFacts.entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "./style.css", status: "resolved" }),
    ]));
    expect(graph.packageContractFacts.declarationEntries.some((entry) => entry.key === "./style.css")).toBe(false);
    fs.unlinkSync(path.join(root, "packages/platform/src/style.css"));
    graph = observe();
    expect(graph.prerequisites).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "package-contract-entries", entry: "./style.css" }),
    ]));
  });

  it("starts browser checks at the selected public entry, excluding an unrelated Node subpath", () => {
    const { observe } = setup();
    const graph = observe();
    expect(evaluateWorkspaceGraph(graph).filter(({ ruleId }) => ruleId === "BOUNDARY-045")).toEqual([]);
    expect(graph.packageContractFacts.browserRoots).toEqual([]);
    expect(graph.unknown).toEqual([]);
  });

  it("starts client runtime checks inside its declared source, excluding build configuration", () => {
    const { root, observe } = setup({ apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] },
    ] });
    write(root, "apps/storefront/vite.config.js", "import path from 'node:path';\nexport default { root: path.resolve('.') };\n");
    write(root, "apps/storefront/src/app/runtime.js", "import path from 'node:path';\nexport const label = path.basename('/label');\n");
    const graph = observe();
    expect(graph.packageContractFacts.browserRoots.map(({ path: filename }) => filename)).toEqual([
      "apps/storefront/src/app/runtime.js",
    ]);
    const violations = evaluateWorkspaceGraph(graph).filter(({ ruleId }) => ruleId === "BOUNDARY-045");
    expect(violations).toEqual([expect.objectContaining({ path: "apps/storefront/src/app/runtime.js" })]);
  });
});
