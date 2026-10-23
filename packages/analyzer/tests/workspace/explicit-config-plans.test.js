import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { loadConfig } from "@repoatlas/analyzer/config";
import { planRepositoryChange, seedWorkspace } from "@repoatlas/analyzer/workspace";
import { linkWorkspaceNodeModules } from "@tests/helpers/link-workspace-node-modules.js";

const roots = [];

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
      kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": true },
    } });
    expect(statePlan.targetContract.architecture.extensions).toHaveProperty("global-state", true);
    expect(await applyRepositoryChangePlan({ root, plan: statePlan })).toMatchObject({ ok: true });
    expect(() => loadConfig(root)).not.toThrow();

    const featurePlan = planRepositoryChange({ root, change: {
      kind: "add-feature", feature: "billing", extensions: { "backend-integration": true },
      decisions: { "api-contracts": "dto" },
      presets: { "backend-integration": { preset: "advanced", version: 1 } },
    } });
    expect(featurePlan.targetContract.architecture.features.billing).toMatchObject({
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
      kind: "configure-tests", scope: { kind: "application", application: "client" }, testing: { coverage: "none" },
    } });
    expect(testingPlan.targetContract.architecture).toEqual(featurePlan.targetContract.architecture);
    expect(await applyRepositoryChangePlan({ root, plan: testingPlan })).toMatchObject({ ok: true });

    const loaded = loadConfig(root);
    expect(loaded.architecture.features).toHaveProperty("orders");
    expect(loaded.architecture.features).toHaveProperty("billing");
    expect(loaded.architecture.features.billing.extensions).toHaveProperty("server-cache", false);
    expect(loaded.architecture.decisions).toHaveProperty("global-state-engine", "react");
    expect(loaded.applications.client.testing.coverage).toBe("none");
  }, 30000);
});
