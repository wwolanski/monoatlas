import { describe, expect, it } from "vitest";
import { architectureDecisionCatalog as catalog, createReferenceArchitecture, getArchitectureOptions, getSeedExampleAvailability, getSeedExclusionReason } from "@repoatlas/analyzer/architecture";

import { explainArchitectureChoice } from "@web/shared/ui/architecture/model/choice-explanation.js";
import { explainSeedExample, explainSeedNode } from "@web/features/seed-design/ui/model/seed-choice-explanation.js";

import type { ArchitectureChoiceOption, DecisionReferenceArchitecture } from "@repoatlas/analyzer/architecture";

function option(reference: DecisionReferenceArchitecture, id: string, value: string): ArchitectureChoiceOption<string> {
  const repository = catalog.decisions[id].scope === "repository";
  const node = reference.nodes.find((entry) => repository ? entry.nodeId === "repository.app" : entry.role === "feature")!;
  return getArchitectureOptions(reference, node, repository ? {} : { featureName: "orders" }).decisions.find((entry) => entry.id === id)!.options.find((entry) => entry.value === value)!;
}

describe("architecture choice explanations", () => {
  it("shows the selected React contract as the source of an incoming binding requirement", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true } } });
    const status = option(reference, "ui-state-binding", "direct");
    expect(status.available).toBe(false);
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "ui-state-binding", value: "direct" }, status);
    expect(explanation.relationships.filter((edge) => !edge.satisfied)).toEqual([expect.objectContaining({
      source: expect.objectContaining({ label: "Shared UI state implementation", values: ["React reducer + context"], state: "Selected", location: "Feature: orders" }),
      target: expect.objectContaining({ label: "UI state binding", values: ["Separate hooks"] }),
      satisfied: false, actual: "Direct consumption", actualLabel: "With this choice",
    })]);
    expect(explanation.technical).toEqual(status.reasons);
  });

  it.each([
    ["ui-state-subscriptions", "ui-state-engine", "ui-state", "Feature: orders"],
    ["state-subscriptions", "state-engine", "client-state", "Feature: orders"],
    ["global-state-subscriptions", "global-state-engine", "global-state", "Entire repository"],
  ])("explains the exact engine needed for %s", (id, engine, extension, location) => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { [extension]: true } } });
    const status = option(reference, id, "atomic");
    expect(status.available).toBe(false);
    const explanation = explainArchitectureChoice(reference, extension === "global-state" ? undefined : "orders", { kind: "decision", id, value: "atomic" }, status);
    const missing = explanation.relationships.filter((edge) => !edge.satisfied);
    expect(missing).toContainEqual(expect.objectContaining({ source: expect.objectContaining({ values: ["Atomic reads"] }),
      target: expect.objectContaining({ label: catalog.decisions[engine].label, values: [catalog.decisions[engine].options.zustand.label], location }) }));
    expect(explanation.notes).toEqual([]);
  });

  it("shows AND requirements separately and preserves the selected feature's values", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true }, features: {
      orders: { decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct", "ui-state-access": "direct" } },
      billing: { decisions: { "ui-state-engine": "react" } },
    } } });
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "ui-state-engine", value: "react" }, option(reference, "ui-state-engine", "react"));
    const missing = explanation.relationships.filter((edge) => !edge.satisfied);
    expect(missing.map((edge) => edge.target.label)).toEqual(["UI state binding", "UI state writes"]);
    expect(missing.every((edge) => edge.source.location === "Feature: orders")).toBe(true);
  });

  it("explains missing capability chains for disabled profiles and switches", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const node = reference.nodes.find((entry) => entry.role === "feature")!;
    const profile = getArchitectureOptions(reference, node, { featureName: "orders" }).presets.find((entry) => entry.module === "backend-integration")!.options[0];
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "preset", id: "backend-integration", value: profile.value }, profile);
    expect(explanation.relationships).toContainEqual(expect.objectContaining({ target: expect.objectContaining({ label: "Backend integration", values: ["On"] }), satisfied: false, actual: "Off" }));
    const capability = explainArchitectureChoice(reference, "orders", { kind: "extension", id: "server-cache", value: true }, { value: true, available: false, requires: ["backend-integration"], reasons: [] });
    expect(capability.relationships[0].target.label).toBe("Backend integration");
  });

  it("keeps explicit feature overrides when explaining a profile candidate", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true }, features: {
      orders: { decisions: { "ui-state-engine": "zustand", "ui-state-binding": "direct" } },
    } } });
    const profile = getArchitectureOptions(reference, reference.nodes.find((entry) => entry.role === "feature")!, { featureName: "orders" }).presets.find((entry) => entry.module === "ui-state")!.options[0];
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "preset", id: "ui-state", value: profile.value }, profile);
    expect(explanation.relationships.filter((edge) => !edge.satisfied)).toEqual([]);
  });

  it.each([undefined, "orders"])("explains the enabled capability that prevents disabling its prerequisite in %s", (featureName) => {
    const extensions = { "backend-integration": true, "server-cache": true };
    const architecture = featureName ? { features: { [featureName]: { extensions } } } : { extensions };
    const reference = createReferenceArchitecture({ featureName: "orders", architecture });
    const extension = getArchitectureOptions(reference, reference.nodes.find((entry) => entry.module === "backend-integration")!, { featureName }).extensions.find((entry) => entry.id === "backend-integration")!;
    const status = extension.options.find((entry) => entry.value === false)!;
    expect(status.available).toBe(false);
    const explanation = explainArchitectureChoice(reference, featureName, { kind: "extension", id: "backend-integration", value: false }, status);
    expect(explanation.relationships).toContainEqual(expect.objectContaining({
      source: expect.objectContaining({ label: "Server cache", values: ["On"] }),
      target: expect.objectContaining({ label: "Backend integration", values: ["On"] }), satisfied: false,
    }));
  });

  it("keeps unclassified composition errors in the technical view without inventing dependency edges", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "ui-hooks", value: "directory" }, {
      value: "directory", available: false, requires: [], reasons: [{ code: "invalid-composition", message: "Unexpected node collision" }],
    });
    expect(explanation.relationships).toEqual([]);
    expect(explanation.notes.join(" ")).toContain("current architecture");
    expect(explanation.notes.join(" ")).not.toContain("Unexpected node collision");
    expect(explanation.technical[0].message).toBe("Unexpected node collision");
  });

  it("uses scope explanations for repository choices viewed from a feature", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "global-state": true } } });
    const status = getArchitectureOptions(reference, reference.nodes.find((entry) => entry.role === "feature")!, { featureName: "orders" }).decisions.find((entry) => entry.id === "global-state-engine")!.options[0];
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "global-state-engine", value: status.value }, status);
    expect(explanation.subject.location).toBe("Entire repository");
    expect(explanation.notes.join(" ")).toContain("entire repository");
  });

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
