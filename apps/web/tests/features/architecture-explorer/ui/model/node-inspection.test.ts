import { createReferenceArchitecture, getNodeInspection } from "@repoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

const reference = createReferenceArchitecture({ featureName: "orders", architecture: {
  extensions: { "backend-integration": true, "server-cache": true },
  decisions: { "cache-invalidation": "events" },
} });
function inspect(path: string) {
  const node = reference.nodes.find((candidate) => candidate.path === path);
  if (!node) throw new Error(`Missing fixture node: ${path}`);
  return getNodeInspection(node, reference.decisionRecord, reference.policyBindings, reference.flows, reference.presetRecord);
}

describe("node inspection context", () => {
  it("keeps feature decisions, flows and reviews out of unrelated repository locations", () => {
    expect(inspect("src")).toEqual({ rules: ["STRUCTURE-003", "STRUCTURE-004", "STRUCTURE-006"], reviews: [], decisions: [], presets: [], flows: [], policies: [] });
  });
  it("lists each automated rule once and separates review guidance", () => {
    const result = inspect("src/features/orders/infrastructure/api/cache/invalidation");
    expect(result.rules.filter((id) => id === "STRUCTURE-005")).toHaveLength(1);
    expect(new Set(result.rules).size).toBe(result.rules.length);
    expect(result.reviews).toEqual(expect.arrayContaining([expect.objectContaining({ label: "Event-driven cache invalidation" })]));
    expect(result.decisions.map((decision) => decision.id)).toEqual(["cache-invalidation", "server-cache-library"]);
    expect(result.flows.length).toBeGreaterThan(0);
    expect(result.policies.length).toBeGreaterThan(0);
    expect(result.rules.every((rule) => /^[A-Z]+-\d+$/.test(rule))).toBe(true);
  });
  it("summarizes active choices at the feature root without unrelated reviews in domain", () => {
    const feature = inspect("src/features/orders");
    expect(feature.decisions).toEqual(reference.decisionRecord.filter((decision) => decision.active));
    expect(inspect("src/features/orders/domain").reviews).toEqual([]);
  });
});
