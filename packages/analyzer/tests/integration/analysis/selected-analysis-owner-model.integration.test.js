/*
 * @scenario-id monoatlas-analysis-selected-scope-owner-model
 * @targets package:analyzer
 * @scenario Selected analysis executes only requested owners while shared declarations keep resolving the complete repository model.
 * @flow Configure application, server, and package owners with a complete testing system → select each owner through the public API → inspect execution and errors.
 * @expect Selected providers run for selected applications only, and sibling testing declarations never become unknown owners.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { analyzeRepository } from "@monoatlas/analyzer";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

const roots = [];

function createRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-selected-owner-model-"));
  roots.push(root);
  return root;
}

function write(root, filename, contents) {
  const absolute = path.join(root, ...filename.split("/"));
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
}

function managedOwner(owner) {
  return { owner, sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null };
}

function nodeSuite(id, owner, cwd) {
  return {
    id,
    owner,
    kind: "unit",
    runner: "node-test",
    runnerVersion: "24.22.1",
    cwd,
    config: null,
    bridgeVersion: null,
    command: null,
    retryPolicy: { retries: 0 },
    requiredCapabilities: ["discovery", "results"],
    files: { include: [`${cwd}/tests/**/*.unit.test.js`], exclude: [] },
    timeoutMs: 120000,
    environment: "node",
    participants: [],
    variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }],
    prerequisites: [],
    coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
  };
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("public selected analysis owner model", () => {
  it("keeps the complete testing declaration resolvable while limiting client and server execution", async () => {
    const root = createRoot();
    const config = repositoryModelConfig({
      apps: [{ id: "storefront", workspaceId: "client", root: "apps/storefront", units: ["orders"] }],
      servers: [{ id: "api", workspaceId: "server", root: "services/api", units: ["orders"] }],
      packages: [{ id: "contracts", workspaceId: "contracts", root: "packages/contracts", name: "@fixture/contracts", capabilities: ["node"] }],
      unmanaged: [],
    });
    for (const [id, tool] of Object.entries(config.tooling.tools)) {
      if (id === "output") continue;
      if (tool && typeof tool === "object") tool.enabled = false;
    }
    config.tooling.typescript.projects = ["tsconfig.json"];
    config.tooling.typescript.lintProject = "tsconfig.json";
    config.tooling.tools.typecheck.projects = ["tsconfig.json"];
    config.testingSystem = {
      apiVersion: "monoatlas.testing-system/v1",
      convention: "owner-mirror/v1",
      owners: [managedOwner("application:storefront"), managedOwner("application:api"), managedOwner("package:contracts")],
      suites: [nodeSuite("client-unit", "application:storefront", "apps/storefront"),
        nodeSuite("server-unit", "application:api", "services/api"),
        nodeSuite("contracts-unit", "package:contracts", "packages/contracts")],
      gates: [],
      requirements: [],
      quarantine: [],
      deviations: [],
    };

    write(root, "package.json", JSON.stringify({ name: "scope-fixture", private: true, type: "module",
      workspaces: ["apps/*", "services/*", "packages/*"] }));
    write(root, "tsconfig.json", JSON.stringify({ compilerOptions: { noEmit: true }, include: ["fixture.ts"] }));
    write(root, "fixture.ts", "export {};\n");
    for (const [directory, name] of [
      ["apps/storefront", "@fixture/storefront"], ["services/api", "@fixture/api"], ["packages/contracts", "@fixture/contracts"],
    ]) write(root, `${directory}/package.json`, JSON.stringify({ name, private: true, type: "module" }));
    write(root, "apps/storefront/src/main.js", "export const storefront = true;\n");
    write(root, "services/api/src/main.js", "export const api = true;\n");
    write(root, "packages/contracts/src/index.js", "export const contract = true;\n");
    write(root, ".monoatlas/config.yaml", JSON.stringify(config));

    for (const selectedOwner of ["contracts", "server", "client"]) {
      const result = await analyzeRepository({ root, command: "repo", scope: { mode: "selected", owners: [selectedOwner] } });

      expect(result.errors).toEqual([]);
      expect(result.repository.applications.map(({ id }) => id).sort()).toEqual(["api", "storefront"]);
      expect(result.repository.packages.map(({ id }) => id)).toEqual(["contracts"]);
      expect(result.scope.selectedWorkspaceIds).toContain(selectedOwner);

      const selectedApplicationIds = new Set(selectedOwner === "client" ? ["storefront"]
        : selectedOwner === "server" ? ["api"] : []);
      const providerApplicationRecords = result.execution.records.filter(({ executor, owner }) =>
        owner?.kind === "application" && executor?.rule !== "workspace-graph");
      expect(providerApplicationRecords.every(({ owner }) => selectedApplicationIds.has(owner.applicationId))).toBe(true);
      expect(result.server?.applications?.map(({ id }) => id) ?? []).toEqual(selectedOwner === "server" ? ["api"] : []);
      expect(providerApplicationRecords.some(({ owner }) => selectedApplicationIds.has(owner.applicationId)))
        .toBe(selectedOwner !== "contracts");
    }
  });
});
