/*
 * @scenario-id monoatlas-analyzer-workspace-global-state-library-plan
 * @targets package:analyzer
 * @scenario adds a runtime dependency to the app manifest when no feature uses Zustand
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: adds a runtime dependency to the app manifest when no feature uses Zustand
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readManifest } from "#tests/support/changes-documents.js";
import { readRepositoryConfiguration } from "@monoatlas/analyzer/architecture";
import { seedWorkspace, planRepositoryChange } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
function fixture(architecture = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-global-library-plan-"));
  roots.push(root);
  seedWorkspace(root, { featureName: "orders", architecture });
  return root;
}
const globalRequest = { kind: "configure-state", scope: appScope, extensions: { "global-state": true },
  decisions: { "global-state-engine": "zustand" } };

describe("global library ownership in state plans", () => {
  it("adds a runtime dependency to the app manifest when no feature uses Zustand", () => {
    const root = fixture();
    const plan = planRepositoryChange({ root, change: globalRequest });
    expect(plan.blockers).toEqual([]);
    const manifest = plan.operations.find((entry) => entry.path === "client/package.json");
    expect(readManifest(manifest!.contents!).dependencies.zustand).toBe("5.0.15");
    expect(plan.libraryIntegration?.manifests[0].packages).toContainEqual(expect.objectContaining({ name: "zustand", requiredBy: ["repository"], action: "add" }));
    expect(plan.tasks.map((entry) => entry.code)).toContain("verify-library-runtime");
  });
  it("retains the global dependency and skips global import migration when disabling feature state", () => {
    const root = fixture({ extensions: { "global-state": true, "client-state": true },
      decisions: { "global-state-engine": "zustand", "state-engine": "zustand" } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: appScope, feature: "orders", extensions: { "client-state": false } } });
    expect(plan.blockers).toEqual([]);
    expect(plan.libraryIntegration?.existingRequirements).toContainEqual(expect.objectContaining({ name: "zustand", requiredBy: ["repository"] }));
    expect(plan.tasks.filter((entry) => entry.code === "migrate-library-import").some((entry) => entry.path?.startsWith("src/app/state/"))).toBe(false);
    expect(readRepositoryConfiguration(plan.targetContract).applications.client.architecture).toHaveProperty(["extensions", "global-state"], true);
  });
  it("retains a feature dependency and skips feature import migration when disabling global state", () => {
    const root = fixture({ extensions: { "global-state": true, "client-state": true },
      decisions: { "global-state-engine": "zustand", "state-engine": "zustand" } });
    const plan = planRepositoryChange({ root, change: { kind: "configure-state", scope: appScope, extensions: { "global-state": false } } });
    expect(plan.blockers).toEqual([]);
    expect(plan.libraryIntegration?.existingRequirements).toContainEqual(expect.objectContaining({ name: "zustand", requiredBy: ["orders"] }));
    expect(plan.tasks.filter((entry) => entry.code === "migrate-library-import").some((entry) => entry.path?.startsWith("src/features/orders/"))).toBe(false);
    expect(readRepositoryConfiguration(plan.targetContract).applications.client.architecture).toHaveProperty(["extensions", "client-state"], true);
  });
});
