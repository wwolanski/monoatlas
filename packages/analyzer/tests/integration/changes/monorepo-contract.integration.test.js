/*
 * @scenario-id repoatlas-analyzer-changes-monorepo-contract
 * @targets package:analyzer
 * @scenario plans an explicit package subpath and preserves existing package exports
 * @flow Open a temporary repository → plan or apply the declared change → inspect files and recovery evidence.
 * @expect The analyzer reports the verified result: plans an explicit package subpath and preserves existing package exports
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { stringify } from "yaml";

import { createServerArchitecture } from "@repoatlas/analyzer/architecture";
import { planRepositoryChange } from "@repoatlas/analyzer/workspace";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];
const contract = {
  kind: "contracts",
  distribution: "source",
  entries: { ".": { source: "src/index.ts", capabilities: ["browser", "node"], kind: "types" } },
};

function write(root, relative, contents) {
  const filename = path.join(root, relative);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-monorepo-contract-"));
  roots.push(root);
  const config = repositoryModelConfig({
    apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: [] }],
    servers: [{ id: "api", workspaceId: "api", root: "services/api", units: ["orders"] }],
    packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@example/contracts", capabilities: ["browser", "node"] }],
    unmanaged: [],
  });
  config.packages.contracts.contract = structuredClone(contract);
  write(root, ".repoatlas/config.yaml", stringify(config));
  write(root, "package.json", `${JSON.stringify({ name: "fixture", private: true, workspaces: ["apps/*", "services/*", "packages/*"] }, null, 2)}\n`);
  write(root, "packages/contracts/package.json", `${JSON.stringify({ name: "@example/contracts", type: "module",
    exports: { ".": { types: "./src/index.ts", import: "./src/index.ts", default: "./src/index.ts" }, "./existing": "./src/existing.ts" } }, null, 2)}\n`);
  write(root, "services/api/package.json", `${JSON.stringify({ name: "@example/api", private: true }, null, 2)}\n`);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("monorepo contract changes", () => {
  it("plans an explicit package subpath and preserves existing package exports", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { kind: "add-subpath", packageId: "contracts", subpath: "./http",
      entry: { source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" } } });

    expect(plan.status).toBe("requires-work");
    expect(plan.scope).toEqual({ kind: "package", packageId: "contracts", path: "packages/contracts" });
    expect(plan.targetContract.packages.contracts.contract.entries["./http"])
      .toEqual({ source: "src/http.ts", capabilities: ["browser", "node"], kind: "runtime" });
    const manifest = JSON.parse(plan.operations.find((operation) => operation.path === "packages/contracts/package.json").contents);
    expect(manifest.exports["./http"]).toEqual({ types: "./src/http.ts", import: "./src/http.ts", default: "./src/http.ts" });
    expect(manifest.exports["./existing"]).toBe("./src/existing.ts");
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["implement-package-subpath", "integrate-package-subpath-consumers"]));
  });

  it("plans package roles, capabilities, and an explicit complete contract with implementation tasks", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts",
      capabilities: ["browser", "node", "tooling"], contract: { ...contract, kind: "pure" },
      policy: { layout: "auto", layers: { domain: "src/domain", application: "src/application" } } } });

    expect(plan.status).toBe("requires-work");
    expect(plan.targetContract.packages.contracts).toMatchObject({ capabilities: ["browser", "node", "tooling"],
      contract: { kind: "pure" }, policy: { enabled: true, layout: "auto", layers: { domain: "src/domain", application: "src/application" } } });
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["verify-package-implementation", "integrate-package-contract"]));
  });

  it("plans server architecture as contract-only work with integration verification", () => {
    const root = fixture();
    const architecture = createServerArchitecture({ units: ["orders"] });
    const plan = planRepositoryChange({ root, change: { kind: "configure-server", application: "api", architecture } });

    expect(plan).toMatchObject({ status: "manual", scope: { kind: "application", application: "api", path: "services/api" },
      targetContract: { applications: { api: { architecture } } } });
    expect(plan.tasks.map(({ code }) => code)).toEqual(expect.arrayContaining(["wire-server-architecture", "verify-server-integration"]));
  });

  it("rejects policy disablement, duplicate public keys, and invalid capability combinations", () => {
    const root = fixture();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", policy: { enabled: false } } }))
      .toThrow("separate policy review");
    expect(() => planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", policy: { enforcePublicImports: false } } }))
      .toThrow("enforcePublicImports requires a separate policy review");
    const duplicate = planRepositoryChange({ root, change: { kind: "add-subpath", packageId: "contracts", subpath: "./existing",
      entry: { source: "src/existing.ts", capabilities: ["browser", "node"], kind: "runtime" } } });
    expect(duplicate.status).toBe("blocked");
    expect(duplicate.blockers).toContainEqual(expect.objectContaining({ code: "package-export-conflict" }));
    const invalid = planRepositoryChange({ root, change: { kind: "configure-package", packageId: "contracts", capabilities: ["browser"],
      contract: { ...contract, entries: { ".": { source: "src/index.ts", capabilities: ["node"], kind: "types" } } } } });
    expect(invalid.status).toBe("blocked");
    expect(invalid.blockers).toContainEqual(expect.objectContaining({ code: "target-contract-invalid" }));
  });
});
