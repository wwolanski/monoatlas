import { describe, expect, it } from "vitest";

import { getArchitectureOptions } from "#src/features/architecture/domain/decision-options.js";
import { resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import { architectureDecisionCatalog, createReferenceArchitecture, normalizeArchitecture } from "#src/public/architecture.js";
import { mutableFixture } from "#tests/support/mutable-fixture.js";
import { compareArchitectureChange } from "@monoatlas/analyzer/architecture";

function disableStateRequest<T extends Parameters<typeof compareArchitectureChange>[0]["change"]>(message: string, expected: T): T {
  const match = /save (\{.*\}) as disable-state\.json/.exec(message);
  if (!match) throw new Error("Missing disable-state.json change request in transition guidance");
  const request: unknown = JSON.parse(match[1]);
  expect(request).toStrictEqual(expected);
  return request as T;
}

const paths = { source: "src", features: "src/features", packages: null, tests: null };
function reference(input = {}, featureName = "orders") {
  return createReferenceArchitecture({ architecture: normalizeArchitecture({ version: 2, ...input })!, paths, featureName });
}
function get(ref: ReturnType<typeof reference>, suffix: string, featureName = "orders") {
  const node = ref.nodes.find((entry) => entry.path.endsWith(suffix));
  return getArchitectureOptions(ref, node!, { featureName });
}

describe("getArchitectureOptions", () => {
  it("shows inactive extension dependencies as unavailable without enabling them", () => {
    const ref = reference();
    const result = get(ref, "/features/orders");
    const operations = result.decisions.find(({ id }) => id === "api-operations");
    expect(operations!.options.every(({ available, reasons }) => !available && reasons.some(({ code }) => code === "extension-required"))).toBe(true);
    expect(ref.architecture.extensions["backend-integration"]).toBeUndefined();
  });

  it("blocks a feature-local change to repository-scoped http-client even at its current value", () => {
    const ref = reference();
    const record = ref.decisionRecord.find(({ id }) => id === "http-client");
    expect(getArchitectureOptions(ref, ref.nodes.find(({ role }) => role === "feature")!, { featureName: "orders" })
      .decisions.find(({ id }) => id === "http-client")!.options.find(({ value }) => value === record!.value))
      .toMatchObject({ available: false, reasons: [{ code: "repository-scope" }] });
  });

  it("offers only the supported colocated and directory selector layouts", () => {
    const ref = reference({ extensions: { "ui-state": true } });
    const selectorOptions = get(ref, "/features/orders").decisions.find(({ id }) => id === "ui-state-selectors")!.options;
    expect(selectorOptions.map(({ value }) => value)).toEqual(["colocated", "directory"]);
    expect(() => reference({ extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "file" } })).toThrow(TypeError);
  });

  it.each(["react", "zustand", "custom"])("keeps %s state binding independent of the fixed presentation hooks boundary", (engine) => {
    const ref = reference({ extensions: { "ui-state": true }, decisions: { "ui-state-engine": engine, "ui-hooks": "directory" } });
    const options = get(ref, "/features/orders").decisions;
    expect(ref.nodes.find(({ nodeId }) => nodeId === "feature.ui-state.bindings")?.path)
      .toBe("src/features/orders/ui/hooks/ui-state");
    expect(options.find(({ id }) => id === "ui-hooks")!.options.every(({ available }) => available)).toBe(true);
    const direct = options.find(({ id }) => id === "ui-state-binding")!.options.find(({ value }) => value === "direct");
    expect(direct!.available).toBe(engine !== "react");
    const directReasons = direct!.reasons.map(({ message }) => message);
    const withoutBindingOutcome = (() => {
      try {
        const withoutBinding = reference({ extensions: { "ui-state": true }, decisions: {
          "ui-state-engine": engine, "ui-state-binding": "direct", "ui-hooks": "directory",
        } });
        return {
          threw: false,
          hasBindings: withoutBinding.nodes.some(({ nodeId }) => nodeId === "feature.ui-state.bindings"),
          hasHooks: withoutBinding.nodes.some(({ nodeId }) => nodeId === "feature.ui-hooks"),
        };
      } catch {
        return { threw: true, hasBindings: null, hasHooks: null };
      }
    })();
    expect(directReasons.some((message) => message.includes("React reducer + context"))).toBe(engine === "react");
    expect(directReasons.some((message) => message.includes('"UI state binding" to use "Separate hooks"'))).toBe(engine === "react");
    expect(withoutBindingOutcome).toEqual(engine === "react"
      ? { threw: true, hasBindings: null, hasHooks: null }
      : { threw: false, hasBindings: false, hasHooks: true });
  });

  it("offers repository choices after checking the template against every named feature", () => {
    const ref = reference({ features: {
      orders: { extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write" } },
      billing: { extensions: { "backend-integration": true }, decisions: { "api-operations": "flat" } },
    } });
    const result = getArchitectureOptions(ref, ref.nodes.find(({ role }) => role === "feature")!);
    const httpClient = result.decisions.find(({ id }) => id === "http-client");
    expect(httpClient!.options.map(({ value, available }) => [value, available])).toEqual([["shared", true], ["feature", true]]);
    for (const option of httpClient!.options) {
      const candidate = mutableFixture(ref.architecture);
      candidate.decisions["http-client"] = option.value;
      for (const name of Object.keys(candidate.features)) {
        expect(() => createReferenceArchitecture({ architecture: candidate, paths, featureName: name })).not.toThrow();
      }
    }
  });

  it("checks repository template candidates while retaining explicit local feature selections", () => {
    const ref = reference({ features: {
      orders: { extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write" } },
    } });
    const result = getArchitectureOptions(ref, ref.nodes.find(({ role }) => role === "feature")!);
    const option = result.decisions.find(({ id }) => id === "http-client")!.options.find(({ value }) => value === "feature");
    expect(option!.available).toBe(true);
    for (const name of Object.keys(ref.architecture.features)) {
      const candidate = mutableFixture(ref.architecture);
      candidate.decisions["http-client"] = "feature";
      expect(candidate.features[name].decisions["api-operations"]).toBe("read-write");
      expect(() => createReferenceArchitecture({ architecture: candidate, paths, featureName: name })).not.toThrow();
    }
  });

  it("isolates orders and billing choices and preserves custom layer names", () => {
    const ref = reference({ layers: { domain: "core", application: "usecases", infrastructure: "adapters", ui: "ui", composition: "wiring" },
      features: { orders: { extensions: { "backend-integration": true }, decisions: { "api-operations": "read-write" } }, billing: {} } });
    const orders = get(ref, "/features/orders");
    const billingRef = createReferenceArchitecture({ architecture: ref.architecture, paths, featureName: "billing" });
    const billing = get(billingRef, "/features/billing", "billing");
    expect(orders.decisions.find(({ id }) => id === "api-operations")!.current).toMatchObject({ owner: "orders", value: "read-write" });
    expect(billing.decisions.find(({ id }) => id === "api-operations")!.current).toMatchObject({ owner: "billing", value: "flat" });
    expect(orders.decisions.find(({ id }) => id === "api-operations")!.options.every(({ available }) => available)).toBe(true);
  });

  it("reports conflicts when disabling an extension required by an explicit selection", () => {
    const ref = reference({ features: { orders: { extensions: { "backend-integration": true, "server-cache": true } } } });
    const option = get(ref, "/features/orders").extensions.find(({ id }) => id === "backend-integration")!.options.find(({ value }) => !value);
    expect(option).toMatchObject({ available: false, reasons: [{ code: "invalid-composition" }] });
  });

  it("keeps raw state-extension disabling unavailable and points to its supported plan", () => {
    const ref = reference({ features: { orders: {
      extensions: { "client-state": true },
      decisions: { "state-access": "direct" },
    } } });
    const option = get(ref, "/features/orders").extensions.find(({ id }) => id === "client-state")!
      .options.find(({ value }) => !value);
    const transition = option!.reasons.find(({ code }) => code === "supported-transition");

    expect(option!.available).toBe(false);
    expect(option!.reasons).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "invalid-composition" }),
      expect.objectContaining({ code: "supported-transition" }),
    ]));
    expect(transition!.message).toContain('"kind":"configure-state"');
    expect(transition!.message).toContain('"feature":"orders"');
    expect(transition!.message).toContain('"client-state":false');
    expect(transition!.message).toContain("matlas plan disable-state.json");
    expect(ref.architecture.features.orders.extensions["client-state"]).toBe(true);
    expect(ref.architecture.features.orders.decisions["state-access"]).toBe("direct");

    const request = disableStateRequest(transition!.message, {
      kind: "configure-state", feature: "orders", extensions: { "client-state": false },
    });
    const comparison = compareArchitectureChange({ contract: { architecture: ref.architecture, paths }, change: request });
    expect(comparison.targetContract.architecture).toMatchObject({
      features: { orders: { extensions: { "client-state": false }, decisions: { "state-access": null } } },
    });
  });

  it("shows disabled repository global state choices at app/state and points to a repository disable plan", () => {
    const inactive = reference();
    const app = inactive.nodes.find(({ nodeId }) => nodeId === "repository.app");
    const availableChoices = getArchitectureOptions(inactive, app!);
    expect(availableChoices.extensions.map(({ id }) => id)).toContain("global-state");
    expect(availableChoices.decisions.map(({ id }) => id)).toContain("global-state-engine");
    expect(availableChoices.decisions.find(({ id }) => id === "global-state-engine")!.options.every(({ available }) => !available)).toBe(true);

    const active = reference({ extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand" } });
    const statePath = active.nodes.find(({ nodeId }) => nodeId === "repository.app-state-dir");
    const result = getArchitectureOptions(active, statePath!);
    const disable = result.extensions.find(({ id }) => id === "global-state")!.options.find(({ value }) => value === false);
    const guidance = disable!.reasons.find(({ code }) => code === "supported-transition")!.message;
    expect(guidance).toContain('"scope":{"kind":"repository"}');
    const request = disableStateRequest(guidance, {
      kind: "configure-state", scope: { kind: "repository" }, extensions: { "global-state": false },
    });
    expect(compareArchitectureChange({ contract: { architecture: active.architecture, paths }, change: request }).scope.kind).toBe("repository");
  });

  it("returns deterministic results and no options for an unknown node", () => {
    const ref = reference();
    const node = ref.nodes.find(({ role }) => role === "feature");
    expect(getArchitectureOptions(ref, node!, { featureName: "orders" })).toEqual(getArchitectureOptions(ref, node!, { featureName: "orders" }));
    expect(getArchitectureOptions(ref, null)).toEqual({ apiVersion: "monoatlas.architecture-options/v1", scope: "repository", owner: "repository", decisions: [], extensions: [], presets: [] });
  });

  it("marks every available decision and extension state as resolvable and composable", () => {
    const ref = reference({ extensions: { "backend-integration": true, "client-state": true, "server-cache": true } });
    const result = get(ref, "/features/orders", "orders");
    const decisionAvailability = [];
    for (const decision of result.decisions) for (const option of decision.options.filter(({ available }) => available)) {
      const selections = mutableFixture(ref.architecture);
      selections.features.orders ??= { decisions: {}, extensions: {} };
      const target = architectureDecisionCatalog.decisions[decision.id].scope === "repository" ? selections : selections.features.orders;
      target.decisions ??= {};
      target.decisions[decision.id] = option.value;
      let resolvesSelection = false;
      let resolutionError = null;
      if (option.available) {
        try {
          const resolved = resolveArchitectureSelections(selections, "orders");
          createReferenceArchitecture({ architecture: selections, paths, featureName: "orders" });
          resolvesSelection = resolved.decisionRecord.some(({ id, value }) => id === decision.id && value === option.value);
        } catch (error) {
          resolutionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        }
      }
      decisionAvailability.push({ id: decision.id, value: option.value, available: option.available, resolvesSelection, resolutionError });
    }
    const extensionAvailability = [];
    for (const extension of result.extensions) for (const option of extension.options.filter(({ available }) => available)) {
      const selections = mutableFixture(ref.architecture);
      selections.features.orders ??= { decisions: {}, extensions: {} };
      const target = architectureDecisionCatalog.extensions[extension.id].scope === "repository" ? selections : selections.features.orders;
      target.extensions ??= {};
      target.extensions[extension.id] = option.value;
      let resolvesSelection = false;
      let resolutionError = null;
      if (option.available) {
        try {
          resolveArchitectureSelections(selections, "orders");
          createReferenceArchitecture({ architecture: selections, paths, featureName: "orders" });
          resolvesSelection = true;
        } catch (error) {
          resolutionError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        }
      }
      extensionAvailability.push({ id: extension.id, value: option.value, available: option.available, resolvesSelection, resolutionError });
    }
    expect(decisionAvailability.length).toBeGreaterThan(0);
    expect(decisionAvailability.map(({ id, value, available, resolvesSelection, resolutionError }) =>
      available && !resolvesSelection ? { id, value, resolutionError } : null)).toEqual(decisionAvailability.map(() => null));
    expect(extensionAvailability.map(({ id, value, available, resolvesSelection, resolutionError }) =>
      available && !resolvesSelection ? { id, value, resolutionError } : null)).toEqual(extensionAvailability.map(() => null));
    expect(Object.keys(architectureDecisionCatalog.decisions).length).toBeGreaterThan(0);
  });
});
