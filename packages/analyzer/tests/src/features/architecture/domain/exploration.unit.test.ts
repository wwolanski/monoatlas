import { describe, expect, it } from "vitest";

import { changeExploration, compareExplorations, exploreArchitecture, getRuleGuide } from "@monoatlas/analyzer/architecture";

describe("single feature exploration", () => {
  const initial = exploreArchitecture({ featureName: "orders" });
  it("resolves extension prerequisites and retires dependent choices on disable", () => {
    const cache = changeExploration(initial, { kind: "extension", id: "server-cache", value: true });
    const delta = compareExplorations(initial, cache);
    expect(delta.changes).toContainEqual(expect.objectContaining({ id: "backend-integration", after: "On" }));
    expect(delta.added).toContain("src/features/orders/infrastructure/api/cache");
    const reset = changeExploration(cache, { kind: "extension", id: "backend-integration", value: false });
    expect(compareExplorations(initial, reset)).toEqual({ changes: [], added: [], removed: [] });
  });
  it("honors an option that requires moving the presentation model", () => {
    const next = changeExploration(initial, { kind: "decision", id: "ui-model-mappers", value: "directory" });
    expect(compareExplorations(initial, next).changes.map(({ id }) => id)).toEqual(["ui-model", "ui-model-mappers"]);
    expect(next.locations.find(({ node }) => node.path.endsWith("/ui/model/mappers"))!.decisions).toContain("ui-model-mappers");
  });
  it("links each reference rule to readable, fact-independent text", () => {
    const guide = getRuleGuide();
    const codes = new Set(guide.map(({ code }) => code));
    expect(codes.size).toBe(guide.length);
    for (const { node } of initial.locations) for (const code of node.rules) expect(codes.has(code)).toBe(true);
    for (const rule of guide) {
      expect(rule.group).toBeTruthy();
      expect(rule.fix).not.toContain("{{");
      expect(rule.reason).not.toContain("{{");
    }
  });
});
