/*
 * @scenario-id monoatlas-testing-owner-context
 * @targets package:analyzer
 * @scenario Context projects testing ownership independently of architecture ownership.
 * @flow Declare repository, technical and application test owners → inspect their files.
 * @expect Testing owners, suite provenance and management reflect inventory evidence.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { expect, it } from "vitest";

import { getAgentContext } from "#src/index.js";

import { repositoryModelConfig } from "../../../../../scripts/acceptance/fixtures/repository-model.mjs";

it("uses the testing inventory for selected files", async () => {
  const root = mkdtempSync(join(tmpdir(), "monoatlas-testing-context-"));
  const write = (file: string, value: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), value);
  };
  try {
    const model = repositoryModelConfig({ apps: [{ id: "storefront", workspaceId: "storefront", root: "apps/storefront", units: ["orders"] }], servers: [], packages: [], unmanaged: [] });
    model.workspaces.execbook = { root: "pilots/execbook", manifest: null };
    model.technical = { execbook: { workspaceId: "execbook", language: "javascript", reason: "Technical fixture." } };
    const suite = (id: string, owner: string, cwd: string, include: string) => ({
      id, owner, kind: "unit", runner: "node-test", runnerVersion: process.version.slice(1), bridgeVersion: null,
      cwd, config: null, command: null, retryPolicy: { retries: 0 }, requiredCapabilities: ["discovery", "results"],
      files: { include: [include], exclude: [] }, timeoutMs: 30000, environment: "node", participants: [],
      variants: [{ id: "node", required: true, project: null, platform: "any", shards: ["1/1"] }], prerequisites: [],
      coverage: { mode: "none", metrics: [], thresholds: {}, include: [], exclude: [] },
    });
    const testingSystem = {
      apiVersion: "monoatlas.testing-system/v1", convention: "owner-mirror/v1",
      owners: [
        { owner: "repository", sourceRoots: ["scripts"], testRoot: "tests", management: "managed", reason: null as string | null },
        { owner: "application:storefront", sourceRoots: ["src"], testRoot: "tests", management: "managed", reason: null as string | null },
        { owner: "technical:execbook", sourceRoots: ["scripts"], testRoot: "tests", management: "unmanaged", reason: "No suite yet." as string | null },
      ],
      suites: [suite("repository-unit", "repository", ".", "tests/scripts/**/*.unit.test.mjs"),
        suite("client-unit", "application:storefront", "apps/storefront", "apps/storefront/tests/**/*.unit.test.js")],
      gates: [{ id: "required-tests", scopeOwners: ["repository", "application:storefront"], requiredSuites: [
        { suite: "repository-unit", variants: ["node"] }, { suite: "client-unit", variants: ["node"] },
      ], requiredCapabilities: [], policy: { allowSkip: false, allowFlaky: false, allowQuarantine: false } }],
      requirements: [], quarantine: [], deviations: [],
    };
    const config = { ...model, testingSystem };
    write(".monoatlas/config.yaml", JSON.stringify(config));
    write("package.json", JSON.stringify({ name: "testing-context", private: true, type: "module" }));
    write("apps/storefront/package.json", JSON.stringify({ name: "storefront", private: true, type: "module" }));
    write("apps/storefront/tests/src/features/orders/total.unit.test.js", 'import test from "node:test"; test("total", () => {});\n');
    write("tests/scripts/identity.unit.test.mjs", 'import test from "node:test"; test("identity", () => {});\n');
    write("tests/support/helper.js", "export const helper = 1;\n");
    write("pilots/execbook/tests/helper.js", "export const helper = 1;\n");
    const query = async (target: string) => {
      const result = await getAgentContext({ root, target });
      if (!("verification" in result)) throw new Error("Expected a resolved context");
      return result;
    };
    const helper = await query("tests/support/helper.js");
    expect(helper.verification.testing).toMatchObject({ status: "managed", owner: { owner: "repository" }, suites: [{ id: "repository-unit", provenance: "owner-candidate" }], gates: [{ id: "required-tests" }] });
    const test = await query("tests/scripts/identity.unit.test.mjs");
    expect(test.verification.testing).toMatchObject({ status: "managed", owner: { owner: "repository" }, suites: [{ id: "repository-unit", provenance: "linked-test" }] });
    const app = await query("apps/storefront/tests/src/features/orders/total.unit.test.js");
    expect(app.verification.testing).toMatchObject({ status: "managed", owner: { owner: "application:storefront" }, suites: [{ id: "client-unit", provenance: "linked-test" }] });
    const unmanaged = await query("pilots/execbook/tests/helper.js");
    expect(unmanaged.verification.testing).toMatchObject({ status: "unmanaged", owner: { owner: "technical:execbook" }, suites: [], gates: [] });
    const technicalOwner = config.testingSystem.owners.find((entry) => entry.owner === "technical:execbook");
    if (!technicalOwner) throw new Error("Missing technical fixture owner");
    technicalOwner.management = "managed";
    technicalOwner.reason = null;
    const repositorySuite = config.testingSystem.suites.find((entry) => entry.id === "repository-unit");
    if (!repositorySuite) throw new Error("Missing repository fixture suite");
    config.testingSystem.suites.push({ ...structuredClone(repositorySuite), id: "technical-unit", owner: "technical:execbook",
      cwd: "pilots/execbook", files: { include: ["pilots/execbook/tests/**/*.unit.test.mjs"], exclude: [] } });
    config.testingSystem.gates[0].scopeOwners.push("technical:execbook");
    config.testingSystem.gates[0].requiredSuites.push({ suite: "technical-unit", variants: ["node"] });
    write("pilots/execbook/tests/example.unit.test.mjs", 'import test from "node:test"; test("example", () => {});\n');
    write(".monoatlas/config.yaml", JSON.stringify(config));
    const technical = await query("pilots/execbook/tests/example.unit.test.mjs");
    expect(technical.verification.testing).toMatchObject({ status: "managed", owner: { owner: "technical:execbook" }, suites: [{ id: "technical-unit", provenance: "linked-test" }], gates: [{ id: "required-tests" }] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
