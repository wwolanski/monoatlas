import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog as catalog, createSeedDesign, createSeedProject } from "@repoatlas/analyzer/architecture";
import { architectureRequirementIds } from "@web/features/structure/domain/architecture-requirements.js";
import { setStructureExtension } from "@web/features/structure/domain/structure-configuration.js";
import type { StructureConfiguration } from "@web/features/structure/domain/structure-configuration.types.js";

const baseline = catalog.blueprints["feature-layered"];

function configured(): StructureConfiguration {
  return {
    options: { decisions: { ...baseline.decisions }, extensions: Object.fromEntries(Object.keys(catalog.extensions).map((id) => [id, true])) },
    featureConfigurations: Object.fromEntries(["orders", "billing"].map((name) => {
      const decisions = Object.fromEntries(Object.entries(catalog.decisions).filter(([, definition]) => definition.scope === "feature")
        .map(([id, definition]) => [id, Object.keys(definition.options).at(-1)!]));
      decisions["ui-state-engine"] = "react";
      decisions["ui-state-binding"] = "hooks";
      decisions["ui-state-access"] = "actions";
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
    const configuration = configured();
    for (const feature of Object.values(configuration.featureConfigurations)) {
      feature.decisions[decision] = value;
      if (decision === "ui-state-engine" && value === "react") feature.decisions["ui-state-access"] = "actions";
      if (decision === "ui-state-binding" && value === "direct" || decision === "ui-state-access" && value === "direct") feature.decisions["ui-state-engine"] = "zustand";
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
