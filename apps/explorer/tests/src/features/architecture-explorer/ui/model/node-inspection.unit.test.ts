import { createReferenceArchitecture, getNodeInspection } from "@monoatlas/analyzer/architecture";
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
  it("summarizes active choices at the feature root and domain-owned review guidance", () => {
    const feature = inspect("src/features/orders");
    expect(feature.decisions).toEqual(reference.decisionRecord.filter((decision) => decision.active));
    expect(feature.reviews.map(({ label }) => label)).toContain("Public consumer contract review");
    expect(feature.reviews.map(({ label }) => label)).not.toContain("Application bootstrap review");
    expect(feature.reviews.map(({ label }) => label)).not.toContain("Shared UI contract review");
    expect(inspect("src/features/orders/domain").reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Domain invariants and purity review" }),
    ]));
  });

  it("shows shared responsibility review guidance at the resolved owner nodes", () => {
    const domainReview = inspect("src/features/orders/domain").reviews.find(({ label }) => label === "Domain invariants and purity review");
    const applicationReview = inspect("src/features/orders/application").reviews.find(({ label }) => label === "Application use-case behavior review");
    const infrastructureReview = inspect("src/features/orders/infrastructure").reviews.find(({ label }) => label === "Infrastructure ingress and mapping review");
    expect(domainReview?.description).toContain("explicit inputs");
    expect(applicationReview?.description).toContain("cancellation");
    expect(infrastructureReview?.description).toContain("normalized failures");
    expect(inspect("src/app/providers").reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Application bootstrap review" }),
    ]));
    expect(inspect("src/shared/ui").reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Shared UI contract review" }),
    ]));
    expect(inspect("src/features/orders/index.ts").reviews).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Public consumer contract review" }),
    ]));
  });
});
