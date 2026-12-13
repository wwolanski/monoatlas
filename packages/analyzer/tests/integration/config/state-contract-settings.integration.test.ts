/*
 * @scenario-id monoatlas-analyzer-config-state-contract-settings
 * @targets package:analyzer
 * @scenario reuses the owner reference across independent files without borrowing another owner's policy
 * @flow Resolve repository and ESLint configuration → analyze the selected source fixture → inspect mapped controls and diagnostics.
 * @expect The analyzer reports the verified result: reuses the owner reference across independent files without borrowing another owner's policy
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { resolveStateFile } from "#src/features/analysis/infrastructure/eslint/state-contract-settings.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
import { createResolverContext } from "#src/features/repository/infrastructure/observation/resolver-context.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true })));

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "monoatlas-state-contract-"));
  roots.push(root);
  return { root, paths: { source: "client", features: "client/features" }, resolverContext: createResolverContext(),
    architecture: { features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } } };
}

const localState = (state: ReturnType<typeof resolveStateFile>) => state.reference!.decisionRecord.find(({ id }) => id === "ui-local-state")!.value;
const resolve = (settings: Omit<ReturnType<typeof fixture>, "architecture"> & { architecture: object }, owner: string, file = "panel.tsx", cwd = settings.root) => resolveStateFile({ settings, cwd,
  filename: path.join(cwd, settings.paths.features, owner, "ui/components", file) });

describe("state contracts shared by atomic checkers", () => {
  it("reuses the owner reference across independent files without borrowing another owner's policy", () => {
    const settings = fixture();
    const orders = resolve(settings, "orders");
    const next = resolve(settings, "orders", "next.tsx");
    const billing = resolve(settings, "billing");
    expect(next.reference).toBe(orders.reference);
    expect(orders.node!.owner).toBe("orders");
    expect(billing.node!.owner).toBe("billing");
    expect(localState(orders)).toBe("components-and-hooks");
    expect(localState(billing)).toBe("components");
    expect(orders.nodeFor(path.join(settings.root, "client/features/billing/ui/components/other.tsx"))!.owner).toBe("billing");
  });

  it("keeps distinct flat-config settings and working directories separate in the same run", () => {
    const settings = fixture();
    const orders = resolve(settings, "orders");
    const alternate = { ...settings, architecture: { decisions: { "ui-local-state": "components" } } };
    const alternateOrders = resolve(alternate, "orders");
    expect(alternateOrders.reference).not.toBe(orders.reference);
    expect(alternateOrders.effectMetadata).not.toBe(orders.effectMetadata);
    expect(alternateOrders.effectMetadata).toEqual(resolvePolicyEffectMetadata(architectureDecisionCatalog, [alternateOrders.reference!]));
    expect(localState(alternateOrders)).toBe("components");
    expect(localState(orders)).toBe("components-and-hooks");
    const relativeRoot = { ...settings, root: "." };
    const relativeOrders = resolve(relativeRoot, "orders", "panel.tsx", settings.root);
    const otherCwd = path.join(settings.root, "other");
    const otherOrders = resolve(relativeRoot, "orders", "panel.tsx", otherCwd);
    expect(otherOrders.node!.owner).toBe("orders");
    expect(otherOrders.reference).not.toBe(relativeOrders.reference);
    expect(otherOrders.effectMetadata).not.toBe(relativeOrders.effectMetadata);
    expect(otherOrders.effectMetadata).toEqual(resolvePolicyEffectMetadata(architectureDecisionCatalog, [otherOrders.reference!]));
  });

  it("resolves edited choices again at the next observation boundary", () => {
    const settings = fixture();
    const before = resolve(settings, "orders");
    settings.architecture.features.orders.decisions["ui-local-state"] = "components";
    settings.resolverContext = createResolverContext();
    const after = resolve(settings, "orders");
    expect(localState(before)).toBe("components-and-hooks");
    expect(localState(after)).toBe("components");
    expect(after.reference).not.toBe(before.reference);
  });

  it("shares effect metadata per resolved reference and refreshes it for a new owner context", () => {
    const settings = fixture();
    const orders = resolve(settings, "orders");
    const nextOrdersFile = resolve(settings, "orders", "next.tsx");
    const billing = resolve(settings, "billing");

    expect(orders.effectMetadata).toBe(nextOrdersFile.effectMetadata);
    expect(orders.effectMetadata).toEqual(resolvePolicyEffectMetadata(architectureDecisionCatalog, [orders.reference!]));
    expect(billing.effectMetadata).not.toBe(orders.effectMetadata);
    expect(billing.effectMetadata).toEqual(resolvePolicyEffectMetadata(architectureDecisionCatalog, [billing.reference!]));

    settings.architecture.features.orders.decisions["ui-local-state"] = "components";
    settings.resolverContext = createResolverContext();
    const changedOrders = resolve(settings, "orders");

    expect(changedOrders.reference).not.toBe(orders.reference);
    expect(changedOrders.effectMetadata).not.toBe(orders.effectMetadata);
    expect(changedOrders.effectMetadata).toEqual(resolvePolicyEffectMetadata(architectureDecisionCatalog, [changedOrders.reference!]));
    expect(localState(changedOrders)).toBe("components");
    expect(localState(orders)).toBe("components-and-hooks");
  });
});
