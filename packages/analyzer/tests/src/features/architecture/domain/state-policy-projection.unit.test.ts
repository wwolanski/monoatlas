import { describe, expect, it } from "vitest";

import { evaluateStateDependency, evaluateStatePolicyEffect, evaluateStateSelector, evaluateStateSubscription, evaluateStateWrite } from "#src/features/architecture/domain/state-policy-contract.js";
import {
  createReferenceArchitecture,
  getArchitecturePolicyProjection,
  resolveArchitecturePolicyModel,
} from "@monoatlas/analyzer/architecture";

const featureReference = (featureName: string, decisions = {}) => createReferenceArchitecture({
  featureName,
  architecture: {
    extensions: { "client-state": true, "ui-state": true },
    decisions: {
      "state-engine": "zustand",
      "state-binding": "hooks",
      "state-access": "actions",
      "state-selectors": "directory",
      "state-subscriptions": "selected",
      "ui-state-engine": "zustand",
      "ui-state-binding": "hooks",
      "ui-state-access": "direct",
      "ui-state-selectors": "colocated",
      "ui-state-subscriptions": "atomic",
      ...decisions,
    },
  },
});

const globalReference = (decisions = {}) => createReferenceArchitecture({
  featureName: "orders",
  architecture: {
    extensions: { "global-state": true },
    decisions: {
      "global-state-engine": "zustand",
      "global-state-binding": "hooks",
      "global-state-access": "actions",
      "global-state-selectors": "directory",
      "global-state-subscriptions": "selected",
      ...decisions,
    },
  },
});

const resolved = (...references: ReturnType<typeof featureReference>[]) => resolveArchitecturePolicyModel({ references });
const effect = (model: ReturnType<typeof resolved>, effectId: string, owner: string) => getArchitecturePolicyProjection(model, { effectId, owner }).effects[0];
const values = (resolvedEffect: ReturnType<typeof effect>) => Object.values(resolvedEffect.parameters);
const location = (resolvedEffect: ReturnType<typeof effect>, path: string) => resolvedEffect.locations.find((entry) => entry.path === path)!;

describe("state policy effect projections", () => {
  it("evaluates owner, reverse, binding, runtime and write requirements independently for actual targets", () => {
    const orders = featureReference("orders");
    const billing = featureReference("billing");
    const target = (reference: ReturnType<typeof featureReference>, module: string, role: string) => reference.nodes.find((node) => node.statePolicy?.module === module && node.stateRole === role);
    const ordersBinding = target(orders, "client-state", "binding");
    const billingStore = target(billing, "client-state", "store");
    const ordersStore = target(orders, "client-state", "store");
    const uiConsumer = orders.nodes.find((node) => node.owner === "orders" && node.uiRole === "components");
    const ordersRuntime = target(orders, "ui-state", "runtime");

    expect(evaluateStateDependency(ordersBinding, billingStore, "owner").permission).toBe("forbidden");
    expect(evaluateStateDependency(ordersStore, ordersBinding, "reverse").permission).toBe("forbidden");
    expect(evaluateStateDependency(uiConsumer, ordersStore, "binding").violation).toBe("binding");
    expect(evaluateStateDependency(uiConsumer, ordersRuntime, "runtime").violation).toBe("runtime");
    expect(evaluateStateWrite(uiConsumer, ordersStore, "setState").permission).toBe("forbidden");
    expect(evaluateStateWrite(uiConsumer, { ...ordersStore!, statePolicy: { ...ordersStore!.statePolicy!, writes: "direct" } }, "setState").permission)
      .toBe("out-of-scope");
  });

  it("retains unresolved target and behavior facts instead of inferring permission from missing diagnostics", () => {
    const reference = featureReference("orders");
    const model = resolved(reference);
    const consumer = reference.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components");
    const store = reference.nodes.find((node) => node.statePolicy?.module === "client-state" && node.stateRole === "store");
    const selector = reference.nodes.find((node) => node.statePolicy?.module === "client-state" && node.stateRole === "selector");
    expect(evaluateStatePolicyEffect(effect(model, "client-state-subscriptions", "orders"), {
      reference, node: consumer, facts: { target: null, hasSelector: true },
    }).permission).toBe("unknown");
    expect(evaluateStateSubscription(store, { hasSelector: true }).permission).toBe("conditional");
    expect(evaluateStateSelector(selector, { runtimeDependency: false }).permission).toBe("conditional");
    expect(evaluateStateSubscription(store, {
      hasSelector: true, identity: false, unstable: false, destructured: false,
    }).permission).toBe("allowed");
  });

  it("projects binding, writes, separated selectors, and Zustand subscription choices from resolved state responsibilities", () => {
    const model = resolved(featureReference("orders"));
    const cases = [
      ["client-state-binding", "hooks", "binding"],
      ["client-state-writes", "actions", "store"],
      ["client-state-selectors", "directory", "selector"],
      ["client-state-subscriptions", "selected", "store"],
    ];

    for (const [id, choice, stateRole] of cases) {
      const projected = effect(model, id, "orders");
      expect(projected).toMatchObject({ scope: "feature", owner: "orders", module: "client-state" });
      expect(projected.projection.support).toBe("spatial");
      expect(Object.keys(projected.locations[0]).sort()).toEqual(["conditions", "nodeId", "path", "permission", "presence", "reason"]);
      expect(values(projected)).toContain(choice);
      expect(projected.locations.some((location) => model.boundaries.some((node) =>
        node.path === location.path && node.statePolicy?.module === "client-state" && node.stateRole === stateRole))).toBe(true);
    }

    const clientBinding = effect(model, "client-state-binding", "orders");
    const clientWrites = effect(model, "client-state-writes", "orders");
    const clientSelectors = effect(model, "client-state-selectors", "orders");
    const clientSubscriptions = effect(model, "client-state-subscriptions", "orders");
    expect(location(clientBinding, "src/features/orders/ui/components").permission).toBe("forbidden");
    expect(location(clientWrites, "src/features/orders/ui/components").permission).toBe("forbidden");
    expect(location(clientSelectors, "src/features/orders/application/state/selectors").permission).toBe("conditional");
    expect(location(clientSubscriptions, "src/features/orders/ui/components").conditions.map(({ id }) => id))
      .toContain("selected-value");

    const uiSubscriptions = effect(model, "ui-state-subscriptions", "orders");
    expect(uiSubscriptions.scope).toBe("feature");
    expect(uiSubscriptions.projection.support).toBe("spatial");
    expect(values(uiSubscriptions)).toContain("atomic");
    expect(location(uiSubscriptions, "src/features/orders/ui/components").conditions.map(({ id }) => id))
      .toContain("atomic-value");
  });

  it("keeps feature overrides attached to their owners", () => {
    const architecture = {
      extensions: { "client-state": true },
      decisions: { "state-engine": "zustand", "state-binding": "hooks", "state-access": "actions" },
      features: { billing: { decisions: { "state-binding": "direct", "state-access": "direct" } } },
    };
    const orders = createReferenceArchitecture({ featureName: "orders", architecture });
    const billing = createReferenceArchitecture({ featureName: "billing", architecture });
    const model = resolved(orders, billing);
    const ordersBinding = effect(model, "client-state-binding", "orders");
    const billingBinding = effect(model, "client-state-binding", "billing");
    const ordersWrites = effect(model, "client-state-writes", "orders");
    const billingWrites = effect(model, "client-state-writes", "billing");

    expect(values(ordersBinding)).toContain("hooks");
    expect(values(billingBinding)).toContain("direct");
    expect(values(ordersWrites)).toContain("actions");
    expect(values(billingWrites)).toContain("direct");
    expect(location(ordersBinding, "src/features/orders/ui/components").permission).toBe("forbidden");
    expect(location(billingBinding, "src/features/billing/ui/components").permission).toBe("conditional");
    expect(location(ordersWrites, "src/features/orders/ui/components").permission).toBe("forbidden");
    expect(location(billingWrites, "src/features/billing/ui/components").permission).toBe("out-of-scope");
    expect(ordersBinding.locations.every(({ path }) => !path.includes("features/billing/"))).toBe(true);
    expect(billingBinding.locations.every(({ path }) => !path.includes("features/orders/"))).toBe(true);
    expect(ordersBinding.instanceId).not.toBe(billingBinding.instanceId);
    expect(billingBinding.origins.find(({ parameter }) => parameter === "mode")!.decision!.source).toBe("feature");
    expect(ordersBinding.origins.find(({ parameter }) => parameter === "mode")!.decision!.source).toBe("configuration");
  });

  it("projects global state at repository scope and keeps subscription changes independent of folder paths", () => {
    const selected = globalReference();
    const atomic = globalReference({ "global-state-subscriptions": "atomic" });
    const before = resolved(selected);
    const after = resolved(atomic);
    const beforeSubscriptions = effect(before, "global-state-subscriptions", "repository");
    const afterSubscriptions = effect(after, "global-state-subscriptions", "repository");

    expect(beforeSubscriptions).toMatchObject({ scope: "repository", owner: "repository", module: "global-state" });
    expect(values(beforeSubscriptions)).toContain("selected");
    expect(values(afterSubscriptions)).toContain("atomic");
    expect(afterSubscriptions.locations.map(({ path }) => path)).toEqual(beforeSubscriptions.locations.map(({ path }) => path));
    expect(after.nodes.map(({ path }) => path)).toEqual(before.nodes.map(({ path }) => path));
  });
});
