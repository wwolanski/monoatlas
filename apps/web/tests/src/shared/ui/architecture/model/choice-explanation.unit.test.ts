import { describe, expect, it } from "vitest";
import { architectureDecisionCatalog as catalog, createReferenceArchitecture, getArchitectureOptions } from "@monoatlas/analyzer/architecture";

import { explainArchitectureChoice } from "@web/shared/ui/architecture/model/choice-explanation.js";

import type { ArchitectureChoiceOption, DecisionReferenceArchitecture } from "@monoatlas/analyzer/architecture";

const partial = (value: Record<string, unknown>): unknown => expect.objectContaining(value) as unknown;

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
    expect(explanation.relationships.filter((edge) => !edge.satisfied)).toEqual([partial({
      source: partial({ label: "Shared UI state implementation", values: ["React reducer + context"], state: "Selected", location: "Feature: orders" }),
      target: partial({ label: "UI state binding", values: ["Separate hooks"] }),
      satisfied: false, actual: "Direct consumption", actualLabel: "With this choice",
    })]);
    expect(explanation.technical).toEqual(status.reasons);
  });

  it("explains that direct UI state access needs Zustand or a custom engine", () => {
    const reference = createReferenceArchitecture({ featureName: "orders", architecture: { extensions: { "ui-state": true } } });
    const status = option(reference, "ui-state-access", "direct");
    expect(status.available).toBe(false);
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "ui-state-access", value: "direct" }, status);
    expect(explanation.relationships).toContainEqual(partial({
      source: partial({ label: "Shared UI state implementation", values: [catalog.decisions["ui-state-engine"].options.react.label], state: "Selected" }),
      target: partial({ label: "UI state writes", values: [catalog.decisions["ui-state-access"].options.actions.label] }),
      satisfied: false,
    }));
    expect(catalog.decisions["ui-state-access"].options.direct.description).toContain("Available for Zustand or custom state");
  });

  it("does not invent a starter requirement for colocated presentation models", () => {
    const reference = createReferenceArchitecture({ featureName: "orders" });
    const viewModel = reference.nodes.find((node) => node.nodeId === "feature.view-model-colocated")!;
    expect(viewModel).toMatchObject({ contentKind: "starter", required: false, presence: "optional" });
    const status = option(reference, "ui-model", "colocated");
    const explanation = explainArchitectureChoice(reference, "orders", { kind: "decision", id: "ui-model", value: "colocated" }, status);
    expect(explanation.relationships).toEqual([]);
    expect(explanation.description).toContain("With neutral starters enabled");
    expect(explanation.description).toContain("components/view-model.ts");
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
    expect(missing).toContainEqual(partial({ source: partial({ values: ["Atomic reads"] }),
      target: partial({ label: catalog.decisions[engine].label, values: [catalog.decisions[engine].options.zustand.label], location }) }));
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
    expect(explanation.relationships).toContainEqual(partial({ target: partial({ label: "Backend integration", values: ["On"] }), satisfied: false, actual: "Off" }));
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
    expect(explanation.relationships).toContainEqual(partial({
      source: partial({ label: "Server cache", values: ["On"] }),
      target: partial({ label: "Backend integration", values: ["On"] }), satisfied: false,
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

});
