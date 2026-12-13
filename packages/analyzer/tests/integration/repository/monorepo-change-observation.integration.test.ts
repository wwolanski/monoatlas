/*
 * @scenario-id monoatlas-analyzer-repository-monorepo-change-observation
 * @targets package:analyzer
 * @scenario fingerprints selected API sources and actual incoming workspace imports
 * @flow Resolve repository files and imports → inspect ownership and adapter facts → compare the observed result.
 * @expect The analyzer reports the verified result: fingerprints selected API sources and actual incoming workspace imports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";
import { observeMonorepoChange } from "../../../src/features/changes/composition/monorepo-change-observation.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function write(root: string, filename: string, value: unknown) {
  const target = path.join(root, filename);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-monorepo-change-"));
  roots.push(root);
  const config = repositoryModelConfig({
    apps: [
      { id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] },
      { id: "admin", workspaceId: "admin", root: "apps/admin", units: [] },
    ],
    servers: [],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@shop/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.tooling.typescript.projects = [];
  config.tooling.typescript.manifest = [];
  config.tooling.tools.typecheck.projects = [];
  write(root, "package.json", { name: "shop", private: true, packageManager: "npm@10.0.0", workspaces: ["apps/*", "packages/*"] });
  write(root, "apps/storefront/package.json", { name: "@shop/storefront", version: "1.0.0" });
  write(root, "apps/admin/package.json", { name: "@shop/admin", version: "1.0.0" });
  write(root, "packages/contracts/package.json", { name: "@shop/contracts", version: "1.0.0", type: "module", exports: { ".": "./src/index.js" } });
  write(root, "packages/contracts/src/index.js", "export const contract = true;\n");
  write(root, "apps/storefront/src/main.js", "export {} from \"../../../packages/contracts/src/index.js\";\n");
  write(root, "apps/admin/src/main.js", "export {};\n");
  write(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
  return { root, config, scope: { kind: "package", packageId: "contracts", path: "packages/contracts" },
    change: { kind: "add-package", packageId: "contracts" } };
}

describe("monorepo change observation", () => {
  it("fingerprints selected API sources and actual incoming workspace imports", () => {
    const { root, config, scope, change } = fixture();
    const observed = observeMonorepoChange(root, config, { scope, change });
    expect(observed.entries.map((entry) => entry.path)).toEqual(expect.arrayContaining([
      "package.json", "packages/contracts/package.json", "packages/contracts/src/index.js", "apps/storefront/package.json",
      "apps/storefront/src/main.js", "pnpm-lock.yaml",
    ]));
    expect(observed.imports.map((edge) => edge.path)).toContain("apps/storefront/src/main.js");
    expect(observed.consumers).toContain("storefront");
    expect(observed.verification.commands).toContain("npm install");
  });

  it("detects newly added consumers while unrelated source edits stay outside the fingerprint", () => {
    const { root, config, scope, change } = fixture();
    const before = observeMonorepoChange(root, config, { scope, change });
    write(root, "apps/admin/src/uses-contract.ts", "export {} from \"../../../packages/contracts/src/index.js\";\n");
    const withConsumer = observeMonorepoChange(root, config, { scope, change });
    expect(withConsumer.consumers).toEqual(["admin", "storefront"]);
    expect(withConsumer.imports.map((edge) => edge.path)).toContain("apps/admin/src/uses-contract.ts");
    expect(withConsumer.entries.map((entry) => entry.path)).toContain("apps/admin/src/uses-contract.ts");

    fs.unlinkSync(path.join(root, "apps/admin/src/uses-contract.ts"));
    const restored = observeMonorepoChange(root, config, { scope, change });
    write(root, "apps/admin/src/unrelated.ts", "export const unrelated = 1;\n");
    const unrelatedEdit = observeMonorepoChange(root, config, { scope, change });
    expect(unrelatedEdit.entries).toEqual(restored.entries);
    expect(unrelatedEdit.imports).toEqual(restored.imports);
    expect(unrelatedEdit.consumers).toEqual(restored.consumers);
    expect(before.consumers).toEqual(["storefront"]);
  });

  it("records symlink and computed import limitations without following linked source", () => {
    const { root, config, scope, change } = fixture();
    const linked = path.join(root, "outside.js");
    fs.writeFileSync(linked, "export const unsafe = true;\n");
    fs.symlinkSync(linked, path.join(root, "packages/contracts/src/linked.js"));
    write(root, "apps/storefront/src/dynamic.js", "const target = \"../../../packages/contracts/src/index.js\"; import(target);\n");

    const observed = observeMonorepoChange(root, config, { scope, change });

    expect(observed.entries.some((entry) => entry.path.endsWith("linked.js"))).toBe(false);
    expect(observed.limitations).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "source-symlink" }),
      expect.objectContaining({ code: "dynamic-or-unresolved-import", path: "apps/storefront/src/dynamic.js" }),
    ]));
  });
});
