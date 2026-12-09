/*
 * @scenario-id repoatlas-analyzer-workspace-explicit-config-plans
 * @targets package:analyzer
 * @scenario applies repository state, feature backend, and application testing changes without reintroducing omitted defaults
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: applies repository state, feature backend, and application testing changes without reintroducing omitted defaults
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { linkWorkspaceNodeModules } from "#tests/support/link-workspace-node-modules.js";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { readRepositoryConfiguration } from "@repoatlas/analyzer/architecture";
import { loadConfig } from "@repoatlas/analyzer/config";
import { planRepositoryChange, seedWorkspace } from "@repoatlas/analyzer/workspace";

const roots = [];
const appScope = { kind: "application", applicationId: "client" };

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-explicit-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", applications: { client: { kind: "react-client", root: "client" } } });
  linkWorkspaceNodeModules(root);
  return root;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("plans preserve explicit architecture configuration", () => {
  it("applies repository state, feature backend, and application testing changes without reintroducing omitted defaults", async () => {
    const root = fixture();

    const statePlan = planRepositoryChange({ root, change: {
      kind: "configure-state", scope: appScope, extensions: { "global-state": true },
    } });
    expect(statePlan.targetContract.applications.client.architecture.extensions).toHaveProperty("global-state", true);
    expect(await applyRepositoryChangePlan({ root, plan: statePlan })).toMatchObject({ ok: true });
    expect(() => loadConfig(root)).not.toThrow();

    const featurePlan = planRepositoryChange({ root, change: {
      kind: "add-feature", scope: appScope, feature: "billing", extensions: { "backend-integration": true },
      decisions: { "api-contracts": "dto" },
      presets: { "backend-integration": { preset: "advanced", version: 1 } },
    } });
    expect(featurePlan.targetContract.applications.client.architecture.features.billing).toMatchObject({
      decisions: { "api-contracts": "dto" }, extensions: { "backend-integration": true },
      presets: { "backend-integration": { preset: "advanced", version: 1 } },
    });
    expect(featurePlan.operations).toContainEqual(expect.objectContaining({
      kind: "create-file", path: "client/src/shared/http/client.ts",
      reason: expect.objectContaining({ code: "activated-repository-requirement" }),
    }));
    expect(await applyRepositoryChangePlan({ root, plan: featurePlan })).toMatchObject({ ok: true });
    expect(fs.readFileSync(path.join(root, "client/src/shared/http/client.ts"), "utf8")).toContain("Configure technical HTTP transport");
    expect(() => loadConfig(root)).not.toThrow();

    const testingPlan = planRepositoryChange({ root, change: {
      kind: "configure-tests", scope: { kind: "application", applicationId: "client" },
      testing: { runner: "vitest", layout: "mirrored", environment: "jsdom", coverage: "none" },
    } });
    expect(testingPlan.targetContract.applications.client.architecture).toEqual(featurePlan.targetContract.applications.client.architecture);
    expect(await applyRepositoryChangePlan({ root, plan: testingPlan })).toMatchObject({ ok: true });

    expect(() => loadConfig(root)).not.toThrow();
    const loaded = readRepositoryConfiguration(parse(fs.readFileSync(path.join(root, ".repoatlas/config.yaml"), "utf8")));
    expect(loaded.applications.client.architecture.features).toHaveProperty("orders");
    expect(loaded.applications.client.architecture.features).toHaveProperty("billing");
    expect(loaded.applications.client.architecture.features.billing.extensions).toHaveProperty("server-cache", false);
    expect(loaded.applications.client.architecture.decisions).toHaveProperty("global-state-engine", "react");
    expect(loaded.applications.client.testing.coverage).toBe("none");
  }, 30000);
});
