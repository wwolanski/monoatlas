import { Theme } from "@radix-ui/themes";
import { createSeedDesign, createSeedProject, resolveArchitecturePolicyModel, previewArchitectureDecision } from "@repoatlas/analyzer/architecture";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigurationChoiceImpact } from "@web/features/seed-design/ui/components/configuration/configuration-choice-impact.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";

import type { ArchitectureInput, SeedProject } from "@repoatlas/analyzer/architecture";

const projectFor = (architecture: ArchitectureInput) => createSeedProject(createSeedDesign({ architecture, featureNames: ["orders", "billing"] }));
const choose = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label, exact: true }));
function policy(project: SeedProject, decisionId = "ui-model", owner = "orders") {
  const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision.id === decisionId));
  return <Theme><ConfigurationPolicyEffects decisionId={decisionId} owner={owner} project={project} effects={effects} /></Theme>;
}

describe("configuration choice workflow", () => {
  it("recalculates from new props and clears stale differences when the editor adopts the viewed choice", () => {
    const before = projectFor({ features: { orders: { decisions: { "ui-model": "colocated" } } } });
    const after = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } } } });
    const { rerender } = render(policy(before));
    choose("Model directory");
    expect(screen.getByRole("status")).toHaveTextContent("Configuration unchanged");
    const checks = screen.getByRole("tabpanel", { name: /^Linked checks/ });
    expect(within(checks).getAllByLabelText("Changed parameters").length).toBeGreaterThan(0);
    rerender(policy(after));
    expect(screen.getByRole("radio", { name: "Model directory", exact: true })).toBeChecked();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(within(checks).queryByLabelText("Changed parameters")).not.toBeInTheDocument();
  });

  it("explains accompanying choices in human labels on demand", () => {
    const project = projectFor({ features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory" } } } });
    render(policy(project));
    choose("Beside components");
    fireEvent.click(screen.getByText(/^Also changes 2 related choices/));
    const related = screen.getByRole("region", { name: "Related choices" });
    expect(related).toHaveTextContent("Presentation mapper placement");
    expect(related).toHaveTextContent("Presentation formatter placement");
    expect(related).toHaveTextContent("Mapper directory → Beside models");
    expect(related).toHaveTextContent("Formatter directory → Beside models");
    expect(related).not.toHaveTextContent("architecture.features");
    expect(screen.queryByText("Enable requirements")).not.toBeInTheDocument();
  });

  it("explains ambiguous choices without showing current requirements as the candidate", () => {
    render(policy(projectFor({ extensions: { "ui-state": true } }), "ui-state-binding"));
    choose("Direct consumption");
    const conflicts = screen.getByRole("list", { name: "Related choices needed" });
    expect(conflicts).toHaveTextContent("Shared UI state implementation");
    expect(conflicts).toHaveTextContent("Zustand");
    expect(screen.getByText(/Resolve the related choices above/)).toBeVisible();
    expect(screen.getByRole("tabpanel", { name: /^Linked checks/ }).querySelectorAll(".configuration-policy-check")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /apply/i })).not.toBeInTheDocument();
  });

  it("does not invent an origin change when the current choice is selected", () => {
    render(policy(projectFor({})));
    choose("Beside components");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText("Origins-only changes")).not.toBeInTheDocument();
    expect(screen.queryByText("No configuration changes.")).not.toBeInTheDocument();
  });


  it("keeps nonempty architecture review consequences available without empty sections", () => {
    const preview = previewArchitectureDecision({ architecture: {}, featureName: "orders", decision: "ui-model", value: "directory" });
    render(<ConfigurationChoiceImpact preview={{ ...preview, configurationChanges: [], consequences: { structure: [], dependencies: [], reviews: [{ id: "mapper-review", before: null, after: { kind: "review", description: "Verify the mapper's presentation responsibility." } }] } }} />);
    fireEvent.click(screen.getByText(/^Also changes/));
    expect(screen.getByRole("region", { name: "Review changes" })).toHaveTextContent("Verify the mapper's presentation responsibility.");
    expect(screen.queryByRole("region", { name: "Structure changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Package changes" })).not.toBeInTheDocument();
  });

  it("shows global accompanying choices and keeps the repository scope clear", () => {
    const project = projectFor({ extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand", "global-state-binding": "direct", "global-state-access": "direct", "global-state-subscriptions": "atomic" } });
    const snapshot = JSON.stringify(project);
    render(policy(project, "global-state-engine", "repository"));
    choose("React reducer + context");
    expect(screen.getByText("Whole repository")).toBeVisible();
    fireEvent.click(screen.getByText(/^Also changes 3 related choices/));
    const related = screen.getByRole("region", { name: "Related choices" });
    for (const label of ["Global state binding", "Global state writes", "Zustand subscription strategy"]) expect(related).toHaveTextContent(label);
    expect(JSON.stringify(project)).toBe(snapshot);
    expect(screen.queryByText("Compared owners:")).not.toBeInTheDocument();
  });
});
