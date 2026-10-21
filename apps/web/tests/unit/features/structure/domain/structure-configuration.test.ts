import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog as catalog, createSeedDesign, createSeedProject, getArchitectureOptions } from "@repoatlas/analyzer/architecture";
import { architectureRequirementIds } from "@web/features/structure/domain/architecture-requirements.js";
import { getStructureDecisionAvailability, setStructureDecision, setStructureExtension } from "@web/features/structure/domain/structure-configuration.js";
import type { StructureConfiguration } from "@web/features/structure/domain/structure-configuration.types.js";

const baseline = catalog.blueprints["feature-layered"];

function configured(): StructureConfiguration {
  return {
    options: { decisions: { ...baseline.decisions }, extensions: Object.fromEntries(Object.keys(catalog.extensions).map((id) => [id, true])) },
    featureConfigurations: Object.fromEntries(["orders", "billing"].map((name) => {
      const decisions = Object.fromEntries(Object.entries(catalog.decisions).filter(([, definition]) => definition.scope === "feature")
        .map(([id]) => [id, baseline.decisions[id]]));
      decisions["use-case-organization"] = "read-write";
      return [name, { decisions, presets: {} }];
    })),
  };
}

function project(configuration: StructureConfiguration): ReturnType<typeof createSeedProject> {
  return createSeedProject(createSeedDesign({
    featureNames: ["orders", "billing"],
    architecture: { ...configuration.options, features: configuration.featureConfigurations },
  }));
}

describe("structure capability transitions", () => {
  const cases = Object.entries(catalog.extensions).flatMap(([extension]) => Object.entries(catalog.decisions)
    .filter(([, definition]) => architectureRequirementIds(definition.requires).includes(extension))
    .flatMap(([decision, definition]) => Object.keys(definition.options).map((value) => ({ extension, decision, value }))));

  it.each(cases)("removes $extension after selecting $decision=$value in every feature", ({ extension, decision, value }) => {
    let configuration = configured();
    for (const featureName of Object.keys(configuration.featureConfigurations)) {
      configuration = setStructureDecision(configuration, featureName, decision, value);
    }
    const before = structuredClone(configuration);
    expect(project(configuration).references.every((reference) => reference.decisionRecord.some((entry) => entry.id === decision && entry.value === value && entry.active))).toBe(true);

    const next = setStructureExtension(configuration, extension, false);
    const resolved = project(next);
    expect(configuration).toEqual(before);
    for (const feature of Object.values(next.featureConfigurations)) {
      expect(feature.decisions).not.toHaveProperty(decision);
      expect(feature.decisions["use-case-organization"]).toBe("read-write");
    }
    for (const reference of resolved.references) {
      const disabled = reference.extensionRecord.filter((entry) => !entry.enabled).map((entry) => entry.id);
      const inactive = reference.decisionRecord.filter((entry) => !entry.active).map((entry) => entry.id);
      expect(disabled).toContain(extension);
      expect(inactive).toContain(decision);
      for (const node of reference.nodes) {
        expect(node.provenance.some((origin) => (origin.kind === "extension" && disabled.includes(origin.id)) ||
          (origin.kind === "decision" && inactive.includes(origin.id)))).toBe(false);
      }
      for (const module of reference.moduleRecord.filter((entry) => !entry.enabled)) expect(module.paths).toEqual([]);
    }
    const restored = setStructureExtension(next, extension, true);
    expect(project(restored).references.every((reference) => reference.decisionRecord.some((entry) => entry.id === decision && entry.active && entry.value === baseline.decisions[decision]))).toBe(true);
  });

  it("keeps repository global-state choices stable across active-feature switches", () => {
    const configuration = configured();
    const beforeFeatures = structuredClone(configuration.featureConfigurations);
    const selectedFromOrders = setStructureDecision(configuration, "orders", "global-state-engine", "zustand");
    expect(selectedFromOrders.options.decisions["global-state-engine"]).toBe("zustand");
    expect(selectedFromOrders.featureConfigurations).toEqual(beforeFeatures);
    const selectedFromBilling = setStructureDecision(selectedFromOrders, "billing", "global-state-selectors", "directory");
    expect(selectedFromBilling.options.decisions["global-state-selectors"]).toBe("directory");
    expect(selectedFromBilling.featureConfigurations).toEqual(beforeFeatures);

    const disabled = setStructureExtension(selectedFromBilling, "global-state", false);
    expect(disabled.options.extensions["global-state"]).toBe(false);
    expect(disabled.featureConfigurations).toEqual(beforeFeatures);
  });

  it("reconciles repository engine dependencies into repository choices and validates the result", () => {
    const configuration = configured();
    Object.assign(configuration.options.decisions, {
      "global-state-engine": "zustand", "global-state-subscriptions": "atomic",
      "global-state-binding": "direct", "global-state-access": "direct", "global-state-selectors": "directory",
    });
    const beforeFeatures = structuredClone(configuration.featureConfigurations);
    const reference = project(configuration).references[0];
    const app = reference.nodes.find((node) => node.nodeId === "repository.app");
    expect(app).toBeDefined();
    const engineOptions = getArchitectureOptions(reference, app ?? null).decisions.find((decision) => decision.id === "global-state-engine")!.options;
    expect(getStructureDecisionAvailability(reference, "orders", "global-state-engine", engineOptions)
      .find((option) => option.value === "react")?.available).toBe(true);

    const next = setStructureDecision(configuration, "orders", "global-state-engine", "react");
    expect(next.options.decisions).toMatchObject({
      "global-state-engine": "react", "global-state-subscriptions": "selected",
      "global-state-binding": "hooks", "global-state-access": "actions", "global-state-selectors": "directory",
    });
    expect(next.featureConfigurations).toEqual(beforeFeatures);
    expect(() => project(next)).not.toThrow();
  });

  it("projects XState providers, binding and effects only for the selected owner", () => {
    const next = setStructureDecision(configured(), "orders", "workflow-engine", "xstate");
    const resolved = project(next);
    const workflowNodes = resolved.references.flatMap((reference) => reference.nodes)
      .filter((node) => node.module === "workflow-state" && node.statePolicy?.status === "runtime");
    expect(workflowNodes.length).toBeGreaterThan(0);
    expect(workflowNodes.every((node) => node.owner === "orders")).toBe(true);
    expect(workflowNodes.find((node) => node.stateRole === "binding")?.role).toBe("ui");
    const dependencies = JSON.parse(resolved.entries.find((entry) => entry.path === "package.json")!.content!).dependencies;
    expect(dependencies).toMatchObject({ xstate: "5.33.3", "@xstate/react": "6.1.0" });
    expect(dependencies).not.toHaveProperty("zustand");
    expect(dependencies).not.toHaveProperty("@tanstack/react-query");
    const restored = project(setStructureDecision(next, "orders", "workflow-engine", "custom"));
    expect(JSON.parse(restored.entries.find((entry) => entry.path === "package.json")!.content!).dependencies).not.toHaveProperty("xstate");
  });

  it("reconciles atomic Zustand subscriptions and direct access when switching to native React", () => {
    const configuration = configured();
    Object.assign(configuration.featureConfigurations.orders.decisions, {
      "ui-state-engine": "zustand", "ui-state-subscriptions": "atomic", "ui-state-binding": "direct",
      "ui-state-access": "direct", "ui-state-selectors": "directory",
    });
    const before = structuredClone(configuration);
    const reference = project(configuration).references.find((entry) => entry.decisionRecord.some((record) => record.owner === "orders"))!;
    const options = getArchitectureOptions(reference, reference.nodes.find((node) => node.role === "feature")!, { featureName: "orders" });
    const engineOptions = options.decisions.find((decision) => decision.id === "ui-state-engine")!.options;
    expect(engineOptions.find((option) => option.value === "react")?.available).toBe(false);
    expect(getStructureDecisionAvailability(reference, "orders", "ui-state-engine", engineOptions)
      .find((option) => option.value === "react")?.available).toBe(true);
    const next = setStructureDecision(configuration, "orders", "ui-state-engine", "react");
    expect(next.featureConfigurations.orders.decisions).toMatchObject({
      "ui-state-engine": "react", "ui-state-subscriptions": "selected", "ui-state-binding": "hooks",
      "ui-state-access": "actions", "ui-state-selectors": "directory",
    });
    expect(next.featureConfigurations.billing).toEqual(before.featureConfigurations.billing);
    expect(configuration).toEqual(before);
    expect(() => project(next)).not.toThrow();
    const nativeReference = project(next).references.find((entry) => entry.decisionRecord.some((record) => record.owner === "orders"))!;
    const nativeOptions = getArchitectureOptions(nativeReference, nativeReference.nodes.find((node) => node.role === "feature")!, { featureName: "orders" });
    const bindingOptions = nativeOptions.decisions.find((decision) => decision.id === "ui-state-binding")!.options;
    expect(getStructureDecisionAvailability(nativeReference, "orders", "ui-state-binding", bindingOptions)
      .find((option) => option.value === "direct")?.available).toBe(false);
  });

  it("preserves selector layout and preset choices when switching native React to Zustand", () => {
    const configuration = configured();
    configuration.featureConfigurations.orders.decisions["ui-state-selectors"] = "directory";
    configuration.featureConfigurations.orders.presets["ui-state"] = { preset: "encapsulated", version: 2 };
    const next = setStructureDecision(configuration, "orders", "ui-state-engine", "zustand");
    expect(next.featureConfigurations.orders.decisions).toMatchObject({
      "ui-state-engine": "zustand", "ui-state-subscriptions": "selected", "ui-state-binding": "hooks",
      "ui-state-access": "actions", "ui-state-selectors": "directory",
    });
    expect(next.featureConfigurations.orders.presets).toEqual(configuration.featureConfigurations.orders.presets);
    expect(() => project(next)).not.toThrow();
  });

  it("clears a disabled UI-state preset while preserving unrelated UI decisions", () => {
    const configuration = configured();
    for (const feature of Object.values(configuration.featureConfigurations)) {
      feature.presets["ui-state"] = { preset: "encapsulated", version: 2 };
      feature.decisions["ui-hooks"] = "directory";
      feature.decisions["ui-model"] = "directory";
    }
    expect(project(configuration).references.every((reference) => reference.presetRecord.some(({ module, preset }) => module === "ui-state" && preset === "encapsulated"))).toBe(true);

    const next = setStructureExtension(configuration, "ui-state", false);
    expect(next.options.extensions["ui-state"]).toBe(false);
    for (const feature of Object.values(next.featureConfigurations)) {
      expect(feature.presets).not.toHaveProperty("ui-state");
      expect(feature.decisions).not.toHaveProperty("ui-state-engine");
      expect(feature.decisions).not.toHaveProperty("ui-state-selectors");
      expect(feature.decisions).toMatchObject({ "ui-hooks": "directory", "ui-model": "directory" });
    }
    expect(project(next).references.every((reference) => reference.presetRecord.every(({ module }) => module !== "ui-state"))).toBe(true);
  });

  it.each(Object.keys(catalog.presets["backend-integration"].options))("clears the %s profile and dependent cache choices across features", (preset) => {
    const configuration = configured();
    const independentFeatureDecisions = Object.fromEntries(Object.entries(configuration.featureConfigurations.orders.decisions)
      .filter(([id]) => catalog.decisions[id].module !== "server-cache" &&
        !architectureRequirementIds(catalog.decisions[id].requires).includes("backend-integration")));
    for (const feature of Object.values(configuration.featureConfigurations)) feature.presets["backend-integration"] = { preset, version: 1 };
    const next = setStructureExtension(configuration, "backend-integration", false);
    expect(next.options.extensions["server-cache"]).toBe(false);
    for (const feature of Object.values(next.featureConfigurations)) {
      expect(feature.presets).toEqual({});
      expect(feature.decisions).toEqual(independentFeatureDecisions);
    }
    const resolved = project(next);
    expect(resolved.entries.some((entry) => /\/api(?:\/|$)|\/events(?:\/|$)|\/composition\/cache(?:\/|$)/.test(entry.path))).toBe(false);
    expect(resolved.references.every((reference) => reference.presetRecord.length === 0 && reference.flows.length === 0)).toBe(true);
  });
});
