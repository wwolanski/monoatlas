import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyRepositoryChangePlan } from "@repoatlas/analyzer";
import { planRepositoryChange, seedWorkspace, validateRepositoryChangePlan } from "@repoatlas/analyzer/workspace";

const roots = [];
const preset = { presets: { "backend-integration": { preset: "simple", version: 1 } } };

function rootWithOrders(explicitPorts = false) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "repoatlas-ports-plan-"));
  roots.push(root);
  seedWorkspace(root, {
    featureName: "orders",
    applications: { client: { kind: "react-client", root: "client" } },
    architecture: {
      version: 2,
      extensions: { "backend-integration": true },
      features: { orders: {
        ...structuredClone(preset),
        extensions: { "explicit-ports": explicitPorts },
      } },
    },
  });
  return root;
}

function write(root, relative, contents) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

function snapshot(root) {
  const files = new Map();
  const visit = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(absolute);
    else files.set(path.relative(root, absolute), fs.readFileSync(absolute));
  });
  visit(root);
  return files;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

describe("configure-ports transition preview", () => {
  it("previews off-to-on with preserved observations and no writes or operations", () => {
    const root = rootWithOrders();
    write(root, "client/src/features/orders/application/order-operations.ts", "export type LoadOrder = (id: string) => Promise<string>;\n");
    write(root, "client/src/features/orders/infrastructure/order-adapter.ts", 'import type { LoadOrder } from "../application/order-operations.js";\nexport const loadOrder: LoadOrder = async (id) => id;\n');
    const before = snapshot(root);

    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports", feature: "orders", extensions: { "explicit-ports": true },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toEqual([]);
    expect(plan.tasks.map((entry) => entry.code)).toEqual(["define-application-ports", "reconcile-port-dependencies"]);
    expect(plan.targetContract.architecture.features.orders.extensions["explicit-ports"]).toBe(true);
    expect(plan.portTransition).toMatchObject({
      direction: "off-to-on",
      targetEnabled: true,
      targetContract: { extension: { id: "explicit-ports", enabled: true }, portsDirectory: "client/src/features/orders/application/ports" },
      observation: { afterBasis: "same-observation-no-automatic-operation" },
    });
    expect(plan.portTransition.observation.before.files).toContain("client/src/features/orders/infrastructure/order-adapter.ts");
    expect(plan.portTransition.observation.before.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "client/src/features/orders/infrastructure/order-adapter.ts", target: "client/src/features/orders/application/order-operations.ts" }),
    ]));
    expect(plan.portTransition.observation.after).toEqual(plan.portTransition.observation.before);
    expect(plan.portTransition.boundaryChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "client/src/features/orders/application/ports", before: null, after: expect.any(Object) }),
    ]));
    expect(plan.portTransition.policyChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "explicit-port-contracts", before: null, after: expect.objectContaining({
        checks: expect.arrayContaining([expect.objectContaining({ rules: expect.arrayContaining(["BOUNDARY-039"]) })]),
      }) }),
    ]));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });

  it("preserves existing ports files on-to-off and rejects mechanical apply", async () => {
    const root = rootWithOrders(true);
    const portsFile = "client/src/features/orders/application/ports/contracts.ts";
    write(root, portsFile, "export interface OrderReader { load(id: string): Promise<string> }\n");
    const before = snapshot(root);

    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports", feature: "orders", extensions: { "explicit-ports": false },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toEqual([]);
    expect(plan.portTransition).toMatchObject({ direction: "on-to-off", targetEnabled: false, targetContract: { portsDirectory: null } });
    expect(plan.portTransition.preservedFiles).toContain(portsFile);
    expect(plan.tasks.map((entry) => entry.code)).toEqual(["review-lightweight-contracts", "review-adapter-dependencies"]);
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    const applied = await applyRepositoryChangePlan({ root, plan, dryRun: true });
    expect(applied).toMatchObject({ ok: false, status: "rejected", issues: [expect.objectContaining({ code: "unsupported-application" })] });
    expect(snapshot(root)).toEqual(before);
  });

  it("keeps a no-op preview requires-work without claiming semantic verification", () => {
    const root = rootWithOrders();
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports", feature: "orders", extensions: { "explicit-ports": false },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toEqual([]);
    expect(plan.portTransition.direction).toBe("unchanged");
    expect(plan.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "review-ports-transition", message: expect.stringContaining("does not verify semantic migration") }),
    ]));
  });

  it("does not allow the existing configure-state request to set explicit ports", () => {
    const root = rootWithOrders();
    expect(() => planRepositoryChange({ root, change: {
      kind: "configure-state", feature: "orders", extensions: { "explicit-ports": true },
    } })).toThrow(/configure-state only changes state and UI organization choices/);
  });
});
