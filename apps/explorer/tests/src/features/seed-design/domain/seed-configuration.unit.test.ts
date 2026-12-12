import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog as catalog, createReferenceArchitecture, createSeedDesign, createSeedProject, getArchitectureOptions } from "@monoatlas/analyzer/architecture";
import { architectureRequirementIds } from "@explorer/shared/lib/architecture-requirements.js";
import { getSeedDecisionAvailability, setSeedDecision, setSeedExtension } from "@explorer/features/seed-design/domain/seed-configuration.js";
import { architectureFromConfiguration } from "@explorer/features/seed-design/application/use-cases/project-seed-design.js";
import type { SeedConfiguration } from "@explorer/features/seed-design/domain/seed-configuration.types.js";

const baseline = catalog.blueprints["feature-layered"];

function configured(): SeedConfiguration {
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

function project(configuration: SeedConfiguration): ReturnType<typeof createSeedProject> {
  return createSeedProject(createSeedDesign({
    featureNames: ["orders", "billing"],
    architecture: architectureFromConfiguration(configuration),
  }));
}

describe("structure capability transitions", () => {
  const cases = Object.entries(catalog.extensions).flatMap(([extension]) => Object.entries(catalog.decisions)
    .filter(([, definition]) => architectureRequirementIds(definition.requires).includes(extension))
    .flatMap(([decision, definition]) => Object.keys(definition.options).map((value) => ({ extension, decision, value }))));

  it.each(cases)("removes $extension after selecting $decision=$value in every feature", ({ extension, decision, value }) => {
    let configuration = configured();
    // Direct binding/access permit several engines. Supply the engine explicitly;
    // reconciliation now returns an ambiguity instead of choosing by array order.
    if (["ui-state-binding", "ui-state-access"].includes(decision) && value === "direct") {
      for (const feature of Object.values(configuration.featureConfigurations)) feature.decisions["ui-state-engine"] = "zustand";
    }
    if (["global-state-binding", "global-state-access"].includes(decision) && value === "direct") {
      configuration.options = { ...configuration.options, decisions: { ...configuration.options.decisions, "global-state-engine": "zustand" } };
    }
    for (const featureName of Object.keys(configuration.featureConfigurations)) {
      configuration = setSeedDecision(configuration, featureName, decision, value);
    }
    const before = structuredClone(configuration);
    expect(project(configuration).references.every((reference) => reference.decisionRecord.some((entry) => entry.id === decision && entry.value === value && entry.active))).toBe(true);

    const next = setSeedExtension(configuration, extension, false);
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
    const restored = setSeedExtension(next, extension, true);
    expect(project(restored).references.every((reference) => reference.decisionRecord.some((entry) => entry.id === decision && entry.active && entry.value === baseline.decisions[decision]))).toBe(true);
  });

  it("enables prerequisites in features with local overrides when turning on cache for the whole application", () => {
    const configuration = setSeedExtension(configured(), "server-cache", false);
    configuration.featureConfigurations.billing.extensions = { "backend-integration": false, "ports-and-adapters": false };
    const previous = project(configuration);
    expect(previous.references.filter((reference) => reference.extensionRecord.some((entry) => entry.id === "backend-integration" && !entry.enabled))).toHaveLength(1);
    const next = setSeedExtension(configuration, "server-cache", true);
    for (const reference of project(next).references) {
      expect(reference.extensionRecord.filter(({ id, enabled }) => ["backend-integration", "server-cache"].includes(id) && enabled)).toHaveLength(2);
    }
    expect(next.featureConfigurations.billing.extensions).toEqual({ "ports-and-adapters": false });
  });

  it("places inventory reservation examples inside the selected read/write application owner", () => {
    const references = project(configured()).references;

    for (const reference of references) {
      const example = reference.nodes.find((node) => node.nodeId === "feature.example.inventory-reservation.use-case");
      const useCasePath = example?.path ?? "";
      expect(useCasePath).toMatch(/\/application\/write\/_reserve-stock-use-case\.example\.ts$/);
      expect(reference.nodes.some((node) => node.path === useCasePath.slice(0, useCasePath.lastIndexOf("/")) && node.kind === "directory")).toBe(true);
      expect(reference.nodes.find((node) => node.nodeId === "feature.example.inventory-reservation.composition")?.path)
        .toMatch(/\/composition\/_create-stock-reservation\.example\.tsx$/);
    }
  });

  it("keeps repository global-state choices stable across active-feature switches", () => {
    const configuration = configured();
    const beforeFeatures = structuredClone(configuration.featureConfigurations);
    const selectedFromOrders = setSeedDecision(configuration, "orders", "global-state-engine", "zustand");
    expect(selectedFromOrders.options.decisions["global-state-engine"]).toBe("zustand");
    expect(selectedFromOrders.featureConfigurations).toEqual(beforeFeatures);
    const selectedFromBilling = setSeedDecision(selectedFromOrders, "billing", "global-state-selectors", "directory");
    expect(selectedFromBilling.options.decisions["global-state-selectors"]).toBe("directory");
    expect(selectedFromBilling.featureConfigurations).toEqual(beforeFeatures);

    const disabled = setSeedExtension(selectedFromBilling, "global-state", false);
    expect(disabled.options.extensions["global-state"]).toBe(false);
    expect(disabled.featureConfigurations).toEqual(beforeFeatures);
  });

  it("stores ports-and-adapters overrides by feature and exports only the selected boundary", () => {
    const configuration = configured();
    configuration.featureConfigurations.orders.extensions = { "ports-and-adapters": true, "ui-state": true };
    configuration.featureConfigurations.billing.extensions = { "ports-and-adapters": false };
    const beforeBilling = structuredClone(configuration.featureConfigurations.billing);

    const next = setSeedExtension(configuration, "ports-and-adapters", false, "orders");

    expect(next.options).toEqual(configuration.options);
    expect(next.featureConfigurations.orders.extensions).toEqual({ "ports-and-adapters": false, "ui-state": true });
    expect(next.featureConfigurations.billing).toEqual(beforeBilling);
    expect(next.featureConfigurations.orders.decisions).toEqual(configuration.featureConfigurations.orders.decisions);
    expect(next.featureConfigurations.orders.presets).toEqual(configuration.featureConfigurations.orders.presets);

    const architecture = architectureFromConfiguration(next);
    expect(architecture.features).toMatchObject({
      orders: { extensions: { "ports-and-adapters": false, "ui-state": true } },
      billing: { extensions: { "ports-and-adapters": false } },
    });
    expect(architecture.features?.orders.decisions).not.toHaveProperty("ports-and-adapters-layout");
    expect(architecture.features?.billing.decisions).not.toHaveProperty("ports-and-adapters-layout");
    const resolved = project(next);
    expect(resolved.references.find((reference) => reference.nodes.some((node) => node.owner === "orders" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(false);
    expect(resolved.references.find((reference) => reference.nodes.some((node) => node.owner === "billing" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(false);

    const enabled = setSeedExtension(next, "ports-and-adapters", true, "billing");
    expect(enabled.featureConfigurations.orders.extensions).toEqual({ "ports-and-adapters": false, "ui-state": true });
    expect(project(enabled).references.find((reference) => reference.nodes.some((node) => node.owner === "billing" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(true);

    const globalChange = setSeedExtension(enabled, "ui-state", false);
    expect(globalChange.featureConfigurations.orders.extensions).toEqual({ "ports-and-adapters": false });
    expect(globalChange.featureConfigurations.billing.extensions).toEqual({ "ports-and-adapters": true });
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
    expect(getSeedDecisionAvailability(reference, undefined, "global-state-engine", engineOptions)
      .find((option) => option.value === "react")?.available).toBe(true);

    const next = setSeedDecision(configuration, undefined, "global-state-engine", "react");
    expect(next.options.decisions).toMatchObject({
      "global-state-engine": "react", "global-state-subscriptions": "selected",
      "global-state-binding": "hooks", "global-state-access": "actions", "global-state-selectors": "directory",
    });
    expect(next.featureConfigurations).toEqual(beforeFeatures);
    expect(() => project(next)).not.toThrow();
  });

  it("projects XState providers, binding and effects only for the selected owner", () => {
    const next = setSeedDecision(configured(), "orders", "workflow-engine", "xstate");
    const resolved = project(next);
    const workflowNodes = resolved.references.flatMap((reference) => reference.nodes)
      .filter((node) => node.module === "workflow-state" && node.statePolicy?.status === "runtime");
    expect(workflowNodes.length).toBeGreaterThan(0);
    expect(workflowNodes.every((node) => node.owner === "orders")).toBe(true);
    expect(workflowNodes.find((node) => node.stateRole === "binding")?.role).toBe("ui");
    const dependencies = (JSON.parse(resolved.entries.find((entry) => entry.path === "client/package.json")!.content!) as { dependencies: Record<string, string> }).dependencies;
    expect(dependencies).toMatchObject({ xstate: "5.33.3", "@xstate/react": "6.1.0" });
    expect(dependencies).not.toHaveProperty("zustand");
    expect(dependencies).not.toHaveProperty("@tanstack/react-query");
    const restored = project(setSeedDecision(next, "orders", "workflow-engine", "custom"));
    expect((JSON.parse(restored.entries.find((entry) => entry.path === "client/package.json")!.content!) as { dependencies: Record<string, string> }).dependencies).not.toHaveProperty("xstate");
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
    expect(getSeedDecisionAvailability(reference, "orders", "ui-state-engine", engineOptions)
      .find((option) => option.value === "react")?.available).toBe(true);
    const next = setSeedDecision(configuration, "orders", "ui-state-engine", "react");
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
    expect(getSeedDecisionAvailability(nativeReference, "orders", "ui-state-binding", bindingOptions)
      .find((option) => option.value === "direct")?.available).toBe(false);
  });

  it("preserves selector layout and preset choices when switching native React to Zustand", () => {
    const configuration = configured();
    configuration.featureConfigurations.orders.decisions["ui-state-selectors"] = "directory";
    configuration.featureConfigurations.orders.presets["ui-state"] = { preset: "encapsulated", version: 2 };
    const next = setSeedDecision(configuration, "orders", "ui-state-engine", "zustand");
    expect(next.featureConfigurations.orders.decisions).toMatchObject({
      "ui-state-engine": "zustand", "ui-state-subscriptions": "selected", "ui-state-binding": "hooks",
      "ui-state-access": "actions", "ui-state-selectors": "directory",
    });
    expect(next.featureConfigurations.orders.presets).toEqual(configuration.featureConfigurations.orders.presets);
    expect(() => project(next)).not.toThrow();
  });

  it("keeps the presentation hook boundary when shared UI-state binding becomes direct", () => {
    const configuration = configured();
    configuration.featureConfigurations.orders.decisions["ui-hooks"] = "directory";
    const withState = setSeedDecision(configuration, "orders", "ui-state-engine", "zustand");
    const direct = setSeedDecision(withState, "orders", "ui-state-binding", "direct");
    const references = project(direct).references;

    expect(direct.featureConfigurations.orders.decisions["ui-hooks"]).toBe("directory");
    expect(references.flatMap(({ nodes }) => nodes)).toContainEqual(expect.objectContaining({
      nodeId: "feature.ui-hooks", path: "client/src/features/orders/ui/hooks", contentKind: "structural",
    }));
  });

  it("keeps the default hook boundary after enabling UI state on an initially unconfigured owner", () => {
    const configuration: SeedConfiguration = {
      options: {
        decisions: { ...baseline.decisions },
        extensions: { ...baseline.extensions, "client-state": true, "ui-state": true },
      },
      featureConfigurations: {},
    };
    const withoutFeatureState = setSeedExtension(configuration, "client-state", false);
    const withUIState = setSeedExtension(withoutFeatureState, "ui-state", true);
    const withEngine = setSeedDecision(withUIState, "orders", "ui-state-engine", "zustand", ["orders"]);
    const direct = setSeedDecision(withEngine, "orders", "ui-state-binding", "direct", ["orders"]);
    const projectResult = createSeedProject(createSeedDesign({
      featureNames: ["orders"], architecture: architectureFromConfiguration(direct),
    }));
    const reference = projectResult.references.find((candidate) => candidate.nodes.some((node) => node.role === "feature" && node.owner === "orders"));

    expect(direct.featureConfigurations.orders?.decisions?.["ui-hooks"]).toBeUndefined();
    expect(reference?.nodes).toContainEqual(expect.objectContaining({
      nodeId: "feature.ui-hooks", owner: "orders", path: "client/src/features/orders/ui/hooks",
    }));
  });

  it("clears a disabled UI-state preset while preserving unrelated UI decisions", () => {
    const configuration = configured();
    for (const feature of Object.values(configuration.featureConfigurations)) {
      feature.presets["ui-state"] = { preset: "encapsulated", version: 2 };
      feature.decisions["ui-hooks"] = "directory";
      feature.decisions["ui-model"] = "directory";
    }
    expect(project(configuration).references.every((reference) => reference.presetRecord.some(({ module, preset }) => module === "ui-state" && preset === "encapsulated"))).toBe(true);

    const next = setSeedExtension(configuration, "ui-state", false);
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
    const next = setSeedExtension(configuration, "backend-integration", false);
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


describe("presentation model layout transitions", () => {
  it("selects independent mapper and formatter directories and resets them when colocating models", () => {
    let configuration = configured();
    configuration = setSeedDecision(configuration, "orders", "ui-model", "directory");
    configuration = setSeedDecision(configuration, "orders", "ui-model-mappers", "directory");
    expect(configuration.featureConfigurations.orders.decisions["ui-model-formatters"]).toBe("colocated");
    configuration = setSeedDecision(configuration, "orders", "ui-model-formatters", "directory");
    const reference = createReferenceArchitecture({ architecture: { ...configuration.options, features: configuration.featureConfigurations }, featureName: "orders" });
    const choices = getArchitectureOptions(reference, reference.nodes.find((node) => node.role === "feature")!, { featureName: "orders" }).decisions.find((decision) => decision.id === "ui-model")!;
    expect(getSeedDecisionAvailability(reference, "orders", "ui-model", choices.options).find((option) => option.value === "colocated")?.available).toBe(true);
    configuration = setSeedDecision(configuration, "orders", "ui-model", "colocated");
    expect(configuration.featureConfigurations.orders.decisions).toMatchObject({ "ui-model": "colocated", "ui-model-mappers": "colocated", "ui-model-formatters": "colocated" });
    expect(configuration.featureConfigurations.billing.decisions["ui-model"]).toBe("colocated");
    expect(project(configuration).entries.some((entry) => entry.path.includes("/orders/ui/model"))).toBe(false);
  });
});
