import { architectureDecisionCatalog as catalog, comparePolicyEffects, createReferenceArchitecture, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { describe, expect, it } from "vitest";

import { changedLocations, changedParameters, contractIdentity } from "@explorer/features/contract-changes/ui/model/contract-change-presentation.js";

import type { ResolvedPolicyEffect } from "@monoatlas/analyzer/architecture";

function model(value: string) {
  return resolveArchitecturePolicyModel({ references: [createReferenceArchitecture({ featureName: "orders", architecture: {
    extensions: { "client-state": true }, decisions: { "state-engine": "zustand", "state-access": value },
  } })] });
}

describe("contract change presentation", () => {
  it("uses the owning decision's identity and option labels for state writes", () => {
    const changes = comparePolicyEffects(model("actions"), model("direct")).changes;
    const change = changes.find((entry) => entry.after?.label === "State write access")!;
    expect(change).toBeDefined();
    expect(contractIdentity(change.after!)).toEqual(catalog.decisions["state-access"].identity);
    expect(changedParameters(change)).toContainEqual({
      key: "mode", label: catalog.decisions["state-access"].label,
      before: catalog.decisions["state-access"].options.actions.label,
      title: "Decision: Application state writes · module: Feature application state · scope: feature · owner: orders · source: configuration",
      after: catalog.decisions["state-access"].options.direct.label,
    });
    expect(changedLocations(change).length).toBeGreaterThan(0);
  });

  it("preserves per-location changes when aggregated condition text is identical", () => {
    const resolved = model("actions");
    const effect = resolved.effects.find((item) => item.label === "State write access")!;
    const location = effect.locations.find((item) => item.permission !== "out-of-scope")!;
    const permission = location.permission === "forbidden" ? "allowed" : "forbidden";
    const modified: ResolvedPolicyEffect = { ...effect, locations: effect.locations.map((item) => item === location ? { ...item, permission } : item) };
    const change = { instanceId: effect.instanceId, definitionId: effect.definitionId, owner: effect.owner,
      status: "changed" as const, changed: ["conditions" as const], semanticChange: true, description: "Permissions changed", before: effect, after: modified };
    expect(changedLocations(change)).toHaveLength(1);
    expect(changedLocations(change)[0]).toMatchObject({ path: location.path, before: { permission: location.permission }, after: { permission } });
  });
});
