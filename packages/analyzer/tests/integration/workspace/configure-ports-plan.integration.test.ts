/*
 * @scenario-id monoatlas-analyzer-workspace-configure-ports-plan
 * @targets package:analyzer
 * @scenario keeps the generic transition equivalent to the legacy request and safely applies configuration
 * @flow Create a bounded repository fixture → invoke the declared analyzer responsibility → inspect its result and evidence.
 * @expect The analyzer reports the verified result: keeps the generic transition equivalent to the legacy request and safely applies configuration
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ExplicitArchitecture } from "#src/features/architecture/index.js";
import { applyRepositoryChangePlan } from "@monoatlas/analyzer";
import { planRepositoryChange, seedWorkspace, validateRepositoryChangePlan } from "@monoatlas/analyzer/workspace";

const roots: string[] = [];
const appScope = { kind: "application", applicationId: "client" };
const preset = { presets: { "backend-integration": { preset: "simple", version: 1 } } };

function rootWithOrders(explicitPorts = false, layout = undefined) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-ports-plan-"));
  roots.push(root);
  seedWorkspace(root, {
    featureName: "orders",
    applications: { client: { kind: "react-client", root: "client" } },
    architecture: {
      version: 2,
      extensions: { "backend-integration": true },
      features: { orders: {
        ...structuredClone(preset),
        extensions: { "ports-and-adapters": explicitPorts },
        ...(layout ? { decisions: { "ports-and-adapters-layout": layout } } : {}),
      } },
    },
  });
  return root;
}

function write(root: string, relative: string, contents: string) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents);
  return absolute;
}

function snapshot(root: string) {
  const files = new Map<string, Buffer>();
  const visit = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const absolute = path.join(dir, entry.name);
    if (entry.isDirectory()) visit(absolute);
    else files.set(path.relative(root, absolute), fs.readFileSync(absolute));
  });
  visit(root);
  return files;
}

afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

const genericPorts = (enabled: boolean) => ({ kind: "configure-architecture", scope: appScope, feature: "orders", extensions: { "ports-and-adapters": enabled } });
const legacyPorts = (enabled: boolean) => ({ kind: "configure-ports-and-adapters", scope: appScope, feature: "orders", extensions: { "ports-and-adapters": enabled } });

describe("ports-and-adapters architecture transition", () => {
  it("keeps the generic transition equivalent to the legacy request and safely applies configuration", async () => {
    const root = rootWithOrders();
    write(root, "client/src/features/orders/application/order-operations.ts", "export type LoadOrder = (id: string) => Promise<string>;\n");
    write(root, "client/src/features/orders/infrastructure/order-adapter.ts", 'import type { LoadOrder } from "../application/order-operations.js";\nexport const loadOrder: LoadOrder = async (id) => id;\n');
    write(root, "client/src/features/orders/application/ports/order-port.ts", "export interface OrderPort { load(): string }\n");
    write(root, "client/src/features/orders/infrastructure/adapters/order-adapter.ts", 'import type { OrderPort } from "../../application/ports/order-port.js";\nexport const createOrderAdapter: OrderPort = { load: () => "order" };\n');
    const before = snapshot(root);

    const legacy = planRepositoryChange({ root, change: {
      ...legacyPorts(true),
    } });
    const plan = planRepositoryChange({ root, change: genericPorts(true) });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-config", automatic: true }));
    expect(plan.contractTransition).toMatchObject({ id: "ports-and-adapters" });
    expect(plan.tasks.map((entry) => entry.code)).toEqual(expect.arrayContaining(["define-application-ports", "review-output-adapters", "review-technical-integrations", "reconcile-port-dependencies"]));
    expect(plan.portTransition).toEqual(legacy.portTransition);
    expect(plan.targetContract).toEqual(legacy.targetContract);
    expect(plan.tasks).toEqual(legacy.tasks);
    expect((plan.targetContract.applications.client.architecture as ExplicitArchitecture).features.orders.extensions["ports-and-adapters"]).toBe(true);
    expect(plan.choices.explicit).toContainEqual(expect.objectContaining({ field: "architecture.features.orders.extensions.ports-and-adapters" }));
    expect(plan.comparison!.configurationChanges).toContainEqual(expect.objectContaining({ path: "architecture.features.orders.extensions.ports-and-adapters" }));
    expect(plan.portTransition).toMatchObject({
      direction: "off-to-on",
      targetEnabled: true,
      targetContract: { extension: { id: "ports-and-adapters", enabled: true }, portsDirectory: "client/src/features/orders/application/ports",
        adaptersDirectory: "client/src/features/orders/infrastructure/adapters" },
      observation: { afterBasis: "current-filesystem-under-target-contract" },
      relations: { before: { apiVersion: "monoatlas.ports-and-adapters/v1" }, targetAssessment: { apiVersion: "monoatlas.ports-and-adapters/v1" } },
    });
    expect(plan.portTransition!.observation.before.files).toContain("client/src/features/orders/infrastructure/order-adapter.ts");
    expect(plan.portTransition!.observation.before.imports).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "client/src/features/orders/infrastructure/order-adapter.ts", target: "client/src/features/orders/application/order-operations.ts" }),
    ]));
    expect(plan.portTransition!.observation.after).toEqual(plan.portTransition!.observation.before);
    expect(plan.portTransition!.relations.before.status).toBe("not-run");
    expect(plan.portTransition!.relations.targetAssessment.relations).toContainEqual(expect.objectContaining({
      kind: "implementation", recognition: "recognized",
    }));
    expect(plan.tasks.find((entry) => entry.code === "review-output-adapters")!.relations).toEqual(plan.portTransition!.relations.targetAssessment.relations);
    expect(plan.portTransition!.boundaryChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "client/src/features/orders/application/ports", before: null, after: expect.any(Object) }),
      expect.objectContaining({ path: "client/src/features/orders/infrastructure/adapters", before: null, after: expect.any(Object) }),
    ]));
    expect(plan.portTransition!.policyChanges).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "explicit-port-contracts", before: null, after: expect.objectContaining({
        checks: expect.arrayContaining([expect.objectContaining({ rules: expect.arrayContaining(["BOUNDARY-039"]) })]),
      }) }),
    ]));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(snapshot(root)).toEqual(before);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    for (const file of [
      "client/src/features/orders/application/order-operations.ts",
      "client/src/features/orders/infrastructure/order-adapter.ts",
      "client/src/features/orders/application/ports/order-port.ts",
      "client/src/features/orders/infrastructure/adapters/order-adapter.ts",
    ]) expect(fs.readFileSync(path.join(root, file)).equals(before.get(file)!), file).toBe(true);
  });

  it("preserves existing ports files when safely applying on-to-off", async () => {
    const root = rootWithOrders(true);
    const portsFile = "client/src/features/orders/application/ports/contracts.ts";
    write(root, portsFile, "export interface OrderReader { load(id: string): Promise<string> }\n");
    write(root, "client/src/features/orders/application/ports/order-port.ts", "export interface OrderPort { load(): string }\n");
    write(root, "client/src/features/orders/infrastructure/adapters/order-adapter.ts", 'import type { OrderPort } from "../../application/ports/order-port.js";\nexport const createOrderAdapter: OrderPort = { load: () => "order" };\n');
    const before = snapshot(root);

    const plan = planRepositoryChange({ root, change: {
      ...genericPorts(false),
    } });
    const legacy = planRepositoryChange({ root, change: legacyPorts(false) });

    expect(plan.status).toBe("requires-work");
    expect(plan.operations).toContainEqual(expect.objectContaining({ kind: "update-config", automatic: true }));
    expect(plan.portTransition).toMatchObject({ direction: "on-to-off", targetEnabled: false, targetContract: { portsDirectory: null } });
    expect(plan.portTransition!.preservedFiles).toContain(portsFile);
    expect(plan.portTransition!.relations.before.relations).toContainEqual(expect.objectContaining({
      kind: "implementation", recognition: "recognized",
    }));
    expect(plan.portTransition!.relations.targetAssessment.status).toBe("not-run");
    expect(plan.portTransition).toEqual(legacy.portTransition);
    expect(plan.tasks).toEqual(legacy.tasks);
    expect(plan.tasks.find((entry) => entry.code === "review-adapter-dependencies")!.relations).toEqual(plan.portTransition!.relations.before.relations);
    expect(plan.tasks.map((entry) => entry.code)).toEqual(expect.arrayContaining(["review-lightweight-contracts", "review-adapter-dependencies", "review-technical-integrations"]));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(await applyRepositoryChangePlan({ root, plan, dryRun: true })).toMatchObject({ ok: true, status: "dry-run" });
    expect(snapshot(root)).toEqual(before);
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: true, status: "requires-work" });
    expect(fs.readFileSync(path.join(root, portsFile), "utf8")).toBe("export interface OrderReader { load(id: string): Promise<string> }\n");
    expect(fs.readFileSync(path.join(root, "client/src/features/orders/application/ports/order-port.ts"), "utf8")).toContain("interface OrderPort");
    expect(fs.readFileSync(path.join(root, "client/src/features/orders/infrastructure/adapters/order-adapter.ts"), "utf8")).toContain("createOrderAdapter");
  });

  it("keeps unchanged preview semantics in parity and makes no writes", async () => {
    const root = rootWithOrders();
    const before = snapshot(root);
    const plan = planRepositoryChange({ root, change: genericPorts(false) });
    const legacy = planRepositoryChange({ root, change: legacyPorts(false) });

    expect(plan.status).toBe("manual");
    expect(plan.operations).toEqual([]);
    expect(plan.portTransition!.direction).toBe("unchanged");
    expect(plan.portTransition).toEqual(legacy.portTransition);
    expect(plan.tasks).toEqual(legacy.tasks);
    expect(plan.tasks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "review-ports-transition", message: expect.stringContaining("does not verify semantic migration") }),
    ]));
    expect(await applyRepositoryChangePlan({ root, plan })).toMatchObject({ ok: false, status: "rejected" });
    expect(snapshot(root)).toEqual(before);
  });

  it("plans a feature-local flat-to-directional layout change without guessing file moves", () => {
    const root = rootWithOrders(true);
    const portFile = "client/src/features/orders/application/ports/order-port.ts";
    const adapterFile = "client/src/features/orders/infrastructure/adapters/order-adapter.ts";
    write(root, portFile, "export interface OrderPort { load(): string }\n");
    write(root, adapterFile, 'import type { OrderPort } from "../../application/ports/order-port.js";\nexport const adapter: OrderPort = { load: () => "order" };\n');
    const before = snapshot(root);

    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters", scope: appScope, feature: "orders",
      decisions: { "ports-and-adapters-layout": "directional" },
    } });

    expect(plan.status).toBe("requires-work");
    expect(plan.portTransition).toMatchObject({ direction: "flat-to-directional", targetEnabled: true,
      targetContract: { layout: "directional", portsDirectory: "client/src/features/orders/application/ports",
        adaptersDirectory: "client/src/features/orders/infrastructure/adapters" } });
    expect(plan.tasks).toContainEqual(expect.objectContaining({ code: "review-port-adapter-layout",
      message: expect.stringContaining("does not infer file destinations") }));
    expect(plan.operations.some((operation) => ["move-file", "move-directory"].includes(operation.kind))).toBe(false);
    expect(plan.comparison!.configurationChanges).toContainEqual(expect.objectContaining({
      path: "architecture.features.orders.decisions.ports-and-adapters-layout", before: "flat", after: "directional", requested: true,
    }));
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });

  it("allows explicit directional activation in one reviewed feature plan", () => {
    const root = rootWithOrders();
    const before = snapshot(root);
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters", scope: appScope, feature: "orders",
      extensions: { "ports-and-adapters": true }, decisions: { "ports-and-adapters-layout": "directional" },
    } });

    expect(plan.portTransition).toMatchObject({ direction: "off-to-on", targetEnabled: true, targetContract: { layout: "directional" } });
    expect(plan.tasks.map((entry) => entry.code)).toContain("review-port-adapter-layout");
    expect((plan.targetContract.applications.client.architecture as ExplicitArchitecture).features.orders.decisions["ports-and-adapters-layout"]).toBe("directional");
    expect(validateRepositoryChangePlan({ root, plan }).valid).toBe(true);
    expect(snapshot(root)).toEqual(before);
  });

  it("rejects choosing a layout while disabling ports and adapters", () => {
    const root = rootWithOrders(true);
    expect(() => planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters", scope: appScope, feature: "orders",
      extensions: { "ports-and-adapters": false }, decisions: { "ports-and-adapters-layout": "directional" },
    } })).toThrow(/cannot be selected while disabling/);
  });

  it("does not allow the existing configure-state request to set explicit ports", () => {
    const root = rootWithOrders();
    expect(() => planRepositoryChange({ root, change: {
      kind: "configure-state", scope: appScope, feature: "orders", extensions: { "ports-and-adapters": true },
    } })).toThrow(/configure-state only changes state and UI organization choices/);
  });

  it("rejects unsupported request kinds and saved plan versions", () => {
    const root = rootWithOrders();
    expect(() => planRepositoryChange({ root, change: { kind: "configure-ports", feature: "orders", extensions: { "explicit-ports": true } } }))
      .toThrow(/Unsupported repository change kind: configure-ports\./);
    const plan = planRepositoryChange({ root, change: {
      kind: "configure-ports-and-adapters", scope: appScope, feature: "orders", extensions: { "ports-and-adapters": false },
    } });
    expect(validateRepositoryChangePlan({ root, plan: { ...plan, apiVersion: "monoatlas.change-plan/v2" } }))
      .toMatchObject({ valid: false, issues: [expect.objectContaining({ code: "unsupported-plan-version" })] });
  });
});
