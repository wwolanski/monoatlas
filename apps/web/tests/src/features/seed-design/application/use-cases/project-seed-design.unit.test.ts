import { describe, expect, it } from "vitest";

import { architectureDecisionCatalog as catalog, createSeedDesign, createSeedProject } from "@monoatlas/analyzer/architecture";
import { architectureFromConfiguration, createSeedDocument, createSeedDocumentFromPreset, projectSeedDesign } from "@web/features/seed-design/application/use-cases/project-seed-design.js";
import { editSeedDesign } from "@web/features/seed-design/application/use-cases/edit-seed-design.js";
import { setSeedExtension } from "@web/features/seed-design/domain/seed-configuration.js";

describe("seed preset architecture editing", () => {
  it("starts with the same files and contents as the seed generator for the displayed feature", () => {
    const initial = createSeedDocument();
    const cliProject = createSeedProject(createSeedDesign({ featureNames: initial.featureNames }));
    expect(initial.selection.starters).toBe(false);
    expect(projectSeedDesign(initial).project.fingerprint).toBe(cliProject.fingerprint);
  });

  it("preserves an explicit starter choice when a saved document is projected again", () => {
    const saved = createSeedDocument();
    const selection = { ...saved.selection, starters: true };
    const restored = projectSeedDesign({ ...saved, selection });
    expect(restored.design.selection.starters).toBe(true);
    expect(restored.project.fingerprint).toBe(createSeedProject(createSeedDesign({ featureNames: saved.featureNames, selection })).fingerprint);
  });

  it("lets a repository capability switch disable preset feature overrides and dependants", () => {
    const document = editSeedDesign(createSeedDocumentFromPreset("warehouse-management", createSeedDocument()),
      { type: "extension", id: "backend-integration", enabled: false });
    const configuration = document.configuration;

    expect(configuration.options.extensions["backend-integration"]).toBe(false);
    expect(configuration.featureConfigurations.inventory.extensions).not.toHaveProperty("backend-integration");
    expect(configuration.featureConfigurations.inventory.extensions).not.toHaveProperty("server-cache");
    const projection = projectSeedDesign(document);
    const reference = projection.project.references.find((entry) => entry.nodes.some((node) => node.owner === "inventory" && node.role === "feature"));
    expect(reference?.extensionRecord.find((entry) => entry.id === "backend-integration")?.enabled).toBe(false);
    expect(reference?.extensionRecord.find((entry) => entry.id === "server-cache")?.enabled).toBe(false);
  });

  it("enables the cache prerequisite in a feature imported from a preset", () => {
    const document = createSeedDocumentFromPreset("warehouse-management", createSeedDocument());
    const withBackend = setSeedExtension(document.configuration, "backend-integration", true);
    const inventory = withBackend.featureConfigurations.inventory;
    const configuration = {
      ...withBackend,
      featureConfigurations: {
        ...withBackend.featureConfigurations,
        inventory: {
          ...inventory,
          extensions: { ...inventory.extensions, "backend-integration": false },
        },
      },
    };

    const updated = setSeedExtension(configuration, "server-cache", true);
    const projection = projectSeedDesign({ ...document, configuration: updated });
    const feature = projection.project.references.find((entry) => entry.nodes.some((node) => node.owner === "inventory" && node.role === "feature"));
    expect(feature?.extensionRecord.find(({ id }) => id === "backend-integration")?.enabled).toBe(true);
    expect(feature?.extensionRecord.find(({ id }) => id === "server-cache")?.enabled).toBe(true);
    expect(configuration.featureConfigurations.inventory.extensions["backend-integration"]).toBe(false);
  });

  it("keeps recipe extensions feature-local and retains different overrides after adding a feature", () => {
    let document = createSeedDocumentFromPreset("warehouse-management", createSeedDocument());

    expect(document.configuration.options.extensions["backend-integration"]).toBe(catalog.blueprints["feature-layered"].extensions["backend-integration"]);
    expect(document.configuration.options.extensions["server-cache"]).toBe(catalog.blueprints["feature-layered"].extensions["server-cache"]);
    expect(document.configuration.featureConfigurations.inventory.extensions).toMatchObject({
      "backend-integration": true,
      "server-cache": true,
    });

    document = editSeedDesign(document, { type: "add-feature", name: "returns" });
    document = editSeedDesign(document, { type: "extension", id: "ports-and-adapters", enabled: true, owner: "inventory" });
    document = editSeedDesign(document, { type: "extension", id: "ports-and-adapters", enabled: false, owner: "returns" });

    const architecture = architectureFromConfiguration(document.configuration);
    expect(architecture.extensions).not.toHaveProperty("ports-and-adapters");
    expect(architecture.features?.inventory.extensions).toMatchObject({
      "backend-integration": true,
      "server-cache": true,
      "ports-and-adapters": true,
    });
    expect(architecture.features?.returns.extensions).toEqual({ "ports-and-adapters": false });
    const projection = projectSeedDesign(document);
    expect(projection.project.references.find((reference) => reference.nodes.some((node) => node.owner === "inventory" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(true);
    expect(projection.project.references.find((reference) => reference.nodes.some((node) => node.owner === "returns" && node.role === "feature"))?.nodes.some((node) => node.nodeId === "feature.ports-dir")).toBe(false);
  });
});
