import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog, createReferenceArchitecture, explainArchitectureChoice, isArchitectureDecisionVisible, setArchitectureExtension } from "#src/public/architecture.js";

describe("architecture decision visibility", () => {
  const stateModules = Object.entries(architectureDecisionCatalog.modules).filter(([, module]) => module.state?.subscriptionDecision);

  it.each(stateModules)('shows "%s" subscription choices only for Zustand', (moduleId, module) => {
    const state = module.state;
    if (!state?.subscriptionDecision) throw new Error("Missing subscription decision");
    const subscriptionId = state.subscriptionDecision;
    const engine = architectureDecisionCatalog.decisions[state.engineDecision];
    const nonZustand = Object.keys(engine.options).find((value) => value !== "zustand");
    const makeReference = (value?: string) => {
      const selection = value === undefined ? {} : { [state.engineDecision]: value };
      const requiredExtensions = typeof engine.requires === "string" ? [engine.requires] : engine.requires ?? [];
      const repositoryExtensions = Object.fromEntries(requiredExtensions.filter((id) => architectureDecisionCatalog.extensions[id].scope === "repository").map((id) => [id, true]));
      const featureExtensions = Object.fromEntries(requiredExtensions.filter((id) => architectureDecisionCatalog.extensions[id].scope === "feature").map((id) => [id, true]));
      const architecture = engine.scope === "repository"
        ? { extensions: repositoryExtensions, decisions: selection }
        : { extensions: repositoryExtensions, features: { orders: { extensions: featureExtensions, decisions: selection } } };
      return createReferenceArchitecture({ featureName: "orders", architecture });
    };
    expect(isArchitectureDecisionVisible(makeReference(nonZustand), subscriptionId)).toBe(false);
    expect(isArchitectureDecisionVisible(makeReference("zustand"), subscriptionId)).toBe(true);
    const withoutEngine = makeReference(undefined);
    expect(isArchitectureDecisionVisible({ ...withoutEngine,
      decisionRecord: withoutEngine.decisionRecord.filter((entry) => entry.id !== state.engineDecision) }, subscriptionId)).toBe(false);
  });

  it("keeps implementation and access choices visible for every engine", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    for (const [, module] of stateModules) {
      const state = module.state;
      if (!state) throw new Error("Missing state choices");
      for (const id of [state.engineDecision, state.bindingDecision, state.accessDecision].filter(Boolean)) {
        expect(isArchitectureDecisionVisible(reference, id!)).toBe(true);
      }
    }
  });

  it("keeps unrelated decisions visible and unknown decision ids harmless", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    expect(isArchitectureDecisionVisible(reference, "ui-state-engine")).toBe(true);
    expect(isArchitectureDecisionVisible(reference, "unknown-decision")).toBe(true);
  });

  it("hides subscriptions when the engine is inherited but its extension is disabled locally", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
      extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" },
      features: { orders: { extensions: { "ui-state": false } } },
    } });
    expect(isArchitectureDecisionVisible(reference, "ui-state-subscriptions")).toBe(false);
  });
});

describe("architecture choice guidance", () => {
  it("explains available choices without a warning about incompatibility", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const request = { kind: "decision" as const, id: "ui-model", value: "colocated" };
    const result = explainArchitectureChoice(reference, "orders", request, { value: request.value, available: true, reasons: [], requires: [] });
    expect(result.notes).toEqual([]);
  });

  it("explains and reactivates capabilities with explicitly dormant decisions", () => {
    const dormant: Record<string, string | null> = {
      "ui-state-binding": null, "ui-state-engine": null, "cache-invalidation": null,
    };
    const architecture = { extensions: { "ui-state": false }, decisions: dormant as Record<string, string> };
    const reference = createReferenceArchitecture({ featureName: "orders", architecture });
    const result = explainArchitectureChoice(reference, "orders",
      { kind: "decision", id: "ui-state-engine", value: "react" }, { value: "react", available: false, reasons: [], requires: [] });
    expect(result.relationships).toContainEqual(expect.objectContaining({
      target: expect.objectContaining({ label: "UI state binding" }), actual: "No choice (capability off)", satisfied: false,
    }));
    expect(() => explainArchitectureChoice(reference, "orders",
      { kind: "extension", id: "global-styles", value: false }, { value: false, available: true, reasons: [], requires: [] })).not.toThrow();
    const next = setArchitectureExtension(architecture, "ui-state", true);
    expect(next.decisions).toMatchObject({ "ui-state-engine": "react", "ui-state-binding": "hooks", "cache-invalidation": null });
    expect(architecture.decisions["ui-state-engine"]).toBeNull();
    expect(() => createReferenceArchitecture({ featureName: "orders", architecture: next })).not.toThrow();
  });
});
