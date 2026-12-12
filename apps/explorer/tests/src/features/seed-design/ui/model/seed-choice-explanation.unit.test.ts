import { describe, expect, it } from "vitest";
import { createReferenceArchitecture, getSeedExampleAvailability, getSeedExclusionReason } from "@monoatlas/analyzer/architecture";

import { explainSeedExample, explainSeedNode } from "@explorer/features/seed-design/ui/model/seed-choice-explanation.js";

describe("seed choice explanations", () => {
  it("expands example integration requirements into their actual decision and capability", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const availability = getSeedExampleAvailability("tanstack-query-orders", reference);
    const explanation = explainSeedExample(reference, "orders", "tanstack-query-orders", availability.reasons);
    const missing = explanation.relationships.filter((edge) => !edge.satisfied);
    expect(missing.map((edge) => edge.target.label)).toEqual(["Server cache library", "Server cache", "Backend integration"]);
    expect(missing[0].target.values).toEqual(["TanStack Query v5"]);
  });

  it("keeps the React UI-state definition optional and explains an excluded starter area", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true } } });
    const model = reference.nodes.find((entry) => entry.nodeId === "feature.ui-state.definition")!;
    const reason = getSeedExclusionReason(model, reference);
    expect(reason).toBeNull();
    const area = reference.nodes.find((entry) => entry.seedSelection === "area")!;
    const parentExplanation = explainSeedNode(reference, model, reason, area);
    expect(model.contentKind).toBe("starter");
    expect(parentExplanation.subject.label).toBe("Optional starter file");
    expect(parentExplanation.relationships[0].actual).toBe("Excluded from seed");
    expect(parentExplanation.relationships).toHaveLength(1);
    expect(parentExplanation.technical[0].code).toBe("seed-selection");
    expect(parentExplanation.technical[0].message).toContain("excluded");
  });

  it("keeps neutral starter exclusions independent of enabled architecture choices", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory" } } });
    const definition = reference.nodes.find((entry) => entry.nodeId === "feature.ui-state.definition")!;
    const selectors = reference.nodes.find((entry) => entry.nodeId === "feature.ui-selectors-directory")!;
    expect(getSeedExclusionReason(definition, reference)).toBeNull();
    expect(getSeedExclusionReason(selectors, reference)).toBeNull();
  });
});
