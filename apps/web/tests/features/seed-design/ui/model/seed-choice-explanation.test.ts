import { describe, expect, it } from "vitest";
import { createReferenceArchitecture, getSeedExampleAvailability, getSeedExclusionReason } from "@repoatlas/analyzer/architecture";

import { explainSeedExample, explainSeedNode } from "@web/features/seed-design/ui/model/seed-choice-explanation.js";

describe("seed choice explanations", () => {
  it("expands example integration requirements into their actual decision and capability", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const availability = getSeedExampleAvailability("tanstack-query-orders", reference);
    const explanation = explainSeedExample(reference, "orders", "tanstack-query-orders", availability.reasons);
    const missing = explanation.relationships.filter((edge) => !edge.satisfied);
    expect(missing.map((edge) => edge.target.label)).toEqual(["Server cache library", "Server cache", "Backend integration"]);
    expect(missing[0].target.values).toEqual(["TanStack Query v5"]);
  });

  it("explains runtime-required starters and files under an excluded area", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true } } });
    const model = reference.nodes.find((entry) => entry.nodeId === "feature.ui-state.definition")!;
    const reason = getSeedExclusionReason(model, reference);
    expect(reason).toBeTruthy();
    const explanation = explainSeedNode(reference, model, reason);
    expect(explanation.relationships[0].source.values).toEqual(["React reducer + context"]);
    expect(explanation.relationships[0].target.values).toEqual(["Included in seed"]);
    expect(explanation.relationships[0].conditions).toContainEqual(expect.objectContaining({ label: "Feature UI state", values: ["On"] }));
    const area = reference.nodes.find((entry) => entry.seedSelection === "area")!;
    const parentExplanation = explainSeedNode(reference, model, null, area);
    expect(parentExplanation.relationships[0].actual).toBe("Excluded from seed");
  });

  it("preserves all generation conditions without presenting each condition as independently sufficient", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "directory" } } });
    const directory = reference.nodes.find((entry) => entry.nodeId === "feature.ui-selectors-directory")!;
    const explanation = explainSeedNode(reference, directory, getSeedExclusionReason(directory, reference));
    expect(explanation.relationships).toHaveLength(1);
    expect(explanation.relationships[0].conditions?.map((node) => node.label)).toEqual(["Feature UI state", "UI state selectors"]);
  });
});
