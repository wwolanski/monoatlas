import { describe, expect, it } from "vitest";

import { createSeedDesignFromPreset, createSeedProject, getSeedPresets } from "@monoatlas/analyzer/architecture";

describe("versioned seed presets", () => {
  it.each([
    ["warehouse-management", "inventory", ["inventory-reservation", "tanstack-query-orders", "cart-state", "order-draft", "order-fulfillment"]],
    ["point-of-sale", "checkout", ["tanstack-query-orders", "cart-state", "product-filters"]],
  ])("expands %s as an ordinary design with compatible independent examples", (id, feature, examples) => {
    const design = createSeedDesignFromPreset(`${id}@1`);
    const project = createSeedProject(design);

    expect(design).toMatchObject({
      apiVersion: "monoatlas.seed-design/v2",
      selection: { starters: true, excluded: [], examples: examples.map((example) => ({ id: example, owner: feature }))
        .sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0) },
    });
    expect(Object.keys(design.architecture.features)).toEqual([feature]);
    expect(project.design).toEqual(design);
    expect(project.references).toHaveLength(1);
    expect(design.architecture.features[feature].extensions).toMatchObject({ "backend-integration": true, "client-state": true,
      "server-cache": true, "ui-state": true });
    expect(Object.values(design.architecture.features[feature].decisions)).not.toContain("custom");
    expect(project.entries.some(({ exampleSet }) => exampleSet === "inventory-reservation")).toBe(examples.includes("inventory-reservation"));
  });

  it("publishes version and expansion defaults without exposing mutable catalog objects", () => {
    const presets = getSeedPresets();
    expect(presets.map(({ id, version }) => `${id}@${version}`)).toEqual(["warehouse-management@1", "point-of-sale@1"]);
    (presets[0].featureNames as string[]).push("changed");
    expect(getSeedPresets()[0].featureNames).toEqual(["inventory"]);
  });

  it("applies explicit overrides while replacing selection arrays", () => {
    const design = createSeedDesignFromPreset("point-of-sale", {
      architecture: { features: { checkout: { decisions: { "ui-state-engine": "react" } } } },
      selection: { starters: false, examples: [{ id: "tanstack-query-orders", owner: "checkout" }] },
    });

    expect(design.architecture.features.checkout.decisions["ui-state-engine"]).toBe("react");
    expect(design.selection.starters).toBe(false);
    expect(design.selection.examples).toEqual([{ id: "tanstack-query-orders", owner: "checkout" }]);
    expect(design).not.toHaveProperty("preset");
  });

  it("rejects unknown recipes and unsupported recipe versions", () => {
    expect(() => createSeedDesignFromPreset("warehouse-management@2")).toThrow(/supports version 1/i);
    expect(() => createSeedDesignFromPreset("unknown-recipe")).toThrow(/unknown seed preset/i);
  });
});
