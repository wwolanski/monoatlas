/*
 * @scenario-id monoatlas-analyzer-repository-package-contract-facts
 * @targets package:analyzer
 * @scenario validates public CSS separately from JavaScript and declaration entry graphs
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: validates public CSS separately from JavaScript and declaration entry graphs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { checkWorkspaceGraph } from "#src/features/analysis/infrastructure/checks/workspace-graph.js";
import { evaluateWorkspaceGraph } from "#src/features/architecture/domain/workspace-graph.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";
import { observeWorkspaceImports } from "#src/features/repository/infrastructure/observation/workspace-imports.js";
import { discoverWorkspaceInventory } from "#src/features/repository/infrastructure/observation/workspace-inventory.js";
import { objectAt, parseFixtureJson } from "#tests/support/fixture-json.js";
import { resolveRepositoryConfig } from "@monoatlas/analyzer/config";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const write = (root: string, file: string, source: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), source);
};
const setup = ({ apps = [] }: { apps?: { id: string; workspaceId: string; root: string; units: string[] }[] } = {}) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-package-facts-"));
  roots.push(root);
  const config = repositoryModelConfig({ apps, servers: [], unmanaged: [], packages: [
    { id: "platform", workspaceId: "platform", root: "packages/platform", name: "@shop/platform", capabilities: ["browser", "node"] },
  ] });
  config.packages.platform.contract = { kind: "node", distribution: "publishable", entries: {
    "./browser": { source: "src/browser.js", capabilities: ["browser"], kind: "runtime" },
    "./node": { source: "src/node.js", capabilities: ["node"], kind: "runtime" },
    "./style.css": { source: "src/style.css", capabilities: ["browser"], kind: "asset" },
    "./icons/check": { source: "src/icons/check.js", capabilities: ["node"], kind: "runtime" },
  } };
  write(root, "package.json", JSON.stringify({ name: "test-root", private: true, workspaces: ["packages/*", "apps/*"] }));
  for (const app of apps) write(root, `${app.root}/package.json`, JSON.stringify({ name: `@shop/${app.id}`, type: "module",
    dependencies: { "@shop/platform": "workspace:*" } }));
  write(root, "packages/platform/package.json", JSON.stringify({ name: "@shop/platform", type: "module", exports: {
    "./browser": { types: "./src/browser.d.ts", default: "./src/browser.js" },
    "./node": { types: "./src/node.d.ts", default: "./src/node.js" },
    "./style.css": "./src/style.css",
    "./icons/*": { types: "./src/icons/*.d.ts", default: "./src/icons/*.js" },
    "./closed": null,
  } }));
  write(root, "packages/platform/src/browser.js", "export const label = 'portable';\n");
  write(root, "packages/platform/src/node.js", "export { readFile } from 'node:fs/promises';\n");
  write(root, "packages/platform/src/browser.d.ts", "export declare const label: string;\n");
  write(root, "packages/platform/src/node.d.ts", "export declare const readFile: unknown;\n");
  write(root, "packages/platform/src/style.css", ".label { color: red; }\n");
  write(root, "packages/platform/src/icons/check.js", "export const icon = 'check';\n");
  write(root, "packages/platform/src/icons/check.d.ts", "export declare const icon: string;\n");
  const observe = () => {
    const resolvedConfig = resolveRepositoryConfig(config, root);
    const resolved = resolvedConfig as typeof resolvedConfig & Parameters<typeof discoverWorkspaceInventory>[0]["config"] & NonNullable<Parameters<typeof observeWorkspaceImports>[0]["config"]>;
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
    expect(graph.packageContractFacts.publicExports).toContainEqual(expect.objectContaining({
      workspaceId: "platform", key: "./icons/check", manifestKey: "./icons/*",
    }));
    expect(graph.packageContractFacts.publicExports).not.toContainEqual(expect.objectContaining({ key: "./closed" }));
    expect(graph.packageContractFacts.unknown.filter(({ rule }) => rule === "API-015")).toEqual([]);
    expect(graph.packageContractFacts.declarationEntries.some((entry) => entry.key === "./style.css")).toBe(false);
    fs.unlinkSync(path.join(root, "packages/platform/src/style.css"));
    graph = observe();
    expect(graph.prerequisites).toEqual(expect.arrayContaining([
      expect.objectContaining({ stage: "package-contract-entries", entry: "./style.css" }),
    ]));
  });

  it("expands available wildcard targets and reports each public path missing from the package catalog", () => {
    const { root, observe } = setup({ apps: [
      { id: "client", workspaceId: "client", root: "apps/client", units: ["orders"] },
    ] });
    write(root, "packages/platform/src/icons/remove.js", "export const icon = 'remove';\n");
    write(root, "packages/platform/src/icons/remove.d.ts", "export declare const icon: string;\n");
    write(root, "apps/client/src/icon.js", 'import { icon } from "@shop/platform/icons/remove"; export { icon };\n');
    const graph = observe();
    expect(graph.packageContractFacts.publicExports).toContainEqual(expect.objectContaining({
      workspaceId: "platform", key: "./icons/remove", manifestKey: "./icons/*",
    }));
    expect(graph.packageContractFacts.unknown.filter(({ rule }) => rule === "API-015")).toEqual([]);
    expect(evaluateWorkspaceGraph(graph).filter(({ ruleId }) => ruleId === "API-015")).toEqual([
      expect.objectContaining({
        path: "packages/platform/package.json",
        details: expect.stringContaining('publishes "./icons/remove" without a matching package contract entry'),
        chain: [expect.objectContaining({ path: "apps/client/src/icon.js", specifier: "@shop/platform/icons/remove" })],
      }),
    ]);
    const checkedGraph = graph as Parameters<typeof checkWorkspaceGraph>[0]["graph"];
    const diagnostics = checkWorkspaceGraph({ graph: checkedGraph, root });
    expect(diagnostics.filter(({ ruleId }) => ruleId === "API-015")).toEqual([
      expect.objectContaining({
        provider: { id: "monoatlas", rule: "workspace-graph", version: "2" },
        location: { file: "packages/platform/package.json" },
        message: expect.stringContaining('publishes "./icons/remove"'),
      }),
    ]);
    const apiDiagnostic = diagnostics.find(({ ruleId }) => ruleId === "API-015");
    expect(apiDiagnostic!.message).not.toContain("{{exportKey}}");
    expect(checkWorkspaceGraph({ graph: checkedGraph, root, rules: { "API-015": false } }).some(({ ruleId }) => ruleId === "API-015")).toBe(false);
    expect(checkWorkspaceGraph({ graph: checkedGraph, root, rules: { "API-015": { severity: "warning" } } })
      .find(({ ruleId }) => ruleId === "API-015")?.severity).toBe("warning");
    expect(checkWorkspaceGraph({ graph: checkedGraph, root, rules: { "API-015": { exceptions: ["packages/platform/package.json"] } } })
      .some(({ ruleId }) => ruleId === "API-015")).toBe(false);
  });

  it("keeps wildcard exports outside the observed inventory unknown under their package owner", () => {
    const { root, observe } = setup();
    const manifestPath = path.join(root, "packages/platform/package.json");
    const manifest = parseFixtureJson(fs.readFileSync(manifestPath, "utf8"));
    objectAt(manifest, "exports")["./generated/*"] = "./dist/generated/*.js";
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    const graph = observe();
    expect(graph.packageContractFacts.unknown).toContainEqual(expect.objectContaining({
      rule: "API-015",
      stage: "package-contract-exports",
      workspaceId: "platform",
      owner: expect.objectContaining({ kind: "package", packageId: "platform" }),
      field: "packages/platform/package.json",
      exportKey: "./generated/*",
      reason: expect.stringContaining("No observed package file matches this wildcard target"),
    }));
    expect(evaluateWorkspaceGraph(graph).some(({ ruleId }) => ruleId === "API-015")).toBe(false);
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
