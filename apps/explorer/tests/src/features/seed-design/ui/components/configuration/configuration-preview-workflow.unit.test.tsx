import { Theme } from "@radix-ui/themes";
import { createSeedDesign, createSeedProject, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigurationChoiceImpact } from "@explorer/features/seed-design/ui/components/configuration/configuration-choice-impact.js";
import { ConfigurationPolicyEffects } from "@explorer/features/seed-design/ui/components/configuration/configuration-policy-effects.js";

import type { ArchitectureInput, SeedProject } from "@monoatlas/analyzer/architecture";

const projectFor = (architecture: ArchitectureInput) => createSeedProject(createSeedDesign({ architecture, featureNames: ["orders", "billing"] }));
const openChecks = () => fireEvent.mouseDown(screen.getByRole("tab", { name: /^Linked checks/ }), { button: 0 });
function policy(project: SeedProject, previousProject?: SeedProject, decisionId = "ui-model", owner = "orders") {
  const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision?.id === decisionId));
  return <Theme><ConfigurationPolicyEffects decisionId={decisionId} owner={owner} project={project} previousProject={previousProject} effects={effects} /></Theme>;
}

describe("configuration choice comparison workflow", () => {
  it("uses each newly applied project as the baseline for the next change", () => {
    const a = projectFor({ features: { orders: { decisions: { "ui-model": "colocated" } } } });
    const b = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } } } });
    const c = projectFor({ features: { orders: { decisions: { "ui-model": "colocated" } } } });
    const { rerender } = render(policy(b, a));
    openChecks();
    expect(screen.getAllByLabelText("Changed parameters").some((entry) => entry.textContent?.includes("Beside components → Model directory"))).toBe(true);
    rerender(policy(c, b));
    expect(screen.getAllByLabelText("Changed parameters").some((entry) => entry.textContent?.includes("Model directory → Beside components"))).toBe(true);
    expect(screen.getAllByLabelText("Changed parameters").every((entry) => !entry.textContent?.includes("Beside components → Model directory"))).toBe(true);
  });

  it("does not show a stale diff when only another feature changes", () => {
    const before = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } }, billing: { decisions: { "ui-model": "colocated" } } } });
    const after = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } }, billing: { decisions: { "ui-model": "directory" } } } });
    render(policy(after, before));
    openChecks();
    const checks = screen.getByRole("tabpanel", { name: /^Linked checks/ });
    expect(checks).not.toHaveTextContent("billing");
    expect(within(checks).queryByLabelText("Changed parameters")).not.toBeInTheDocument();
  });

  it("shows related configuration consequences from an applied project comparison", () => {
    const previous = projectFor({ features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory" } } } });
    const current = projectFor({ features: { orders: { decisions: { "ui-model": "colocated", "ui-model-mappers": "colocated", "ui-model-formatters": "colocated" } } } });
    render(policy(current, previous));
    openChecks();
    fireEvent.click(screen.getByText(/^Also changed 2 related choices/));
    const related = screen.getByRole("region", { name: "Related choices" });
    expect(related).toHaveTextContent("Presentation mapper placement");
    expect(related).toHaveTextContent("Presentation formatter placement");
    expect(related.querySelectorAll("dd")).toHaveLength(2);
    expect(related).toHaveTextContent("Mapper directory → Beside models");
    expect(related).toHaveTextContent("Formatter directory → Beside models");
    expect(related).not.toHaveTextContent("architecture.features");
  });

  it("keeps unlinked changes out of a decision when an applied update affects multiple owners", () => {
    const before = projectFor({ features: { orders: { decisions: { "ui-model": "colocated" } }, billing: { decisions: { "ui-local-state": "components-and-hooks" } } } });
    const after = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } }, billing: { decisions: { "ui-local-state": "components" } } } });
    render(policy(after, before));
    openChecks();
    const checks = screen.getByRole("tabpanel", { name: /^Linked checks/ });
    expect(within(checks).getAllByLabelText("Changed parameters").length).toBeGreaterThan(0);
    expect(checks).not.toHaveTextContent("billing");
  });

  it("keeps review consequences available without empty sections", () => {
    render(<ConfigurationChoiceImpact comparison={{ configurationChanges: [], consequences: { structure: [], dependencies: [], reviews: [{ id: "mapper-review", before: null, after: { kind: "review", description: "Verify the mapper's presentation responsibility." } }] } } } />);
    fireEvent.click(screen.getByText(/^Also changed/));
    expect(screen.getByRole("region", { name: "Review changes" })).toHaveTextContent("Verify the mapper's presentation responsibility.");
    expect(screen.queryByRole("region", { name: "Structure changes" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Package changes" })).not.toBeInTheDocument();
  });

  it("keeps repository-wide related choices clear in an applied comparison", () => {
    const previous = projectFor({ extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand", "global-state-binding": "direct", "global-state-access": "direct", "global-state-subscriptions": "atomic" } });
    const current = projectFor({ extensions: { "global-state": true }, decisions: { "global-state-engine": "react", "global-state-binding": "hooks", "global-state-access": "actions", "global-state-subscriptions": "selected" } });
    const snapshot = JSON.stringify(current);
    render(policy(current, previous, "global-state-engine", "repository"));
    openChecks();
    expect(screen.getByText("Whole application")).toBeVisible();
    fireEvent.click(screen.getByText(/^Also changed 3 related choices/));
    const related = screen.getByRole("region", { name: "Related choices" });
    for (const label of ["Global state binding", "Global state writes", "Zustand subscription strategy"]) expect(related).toHaveTextContent(label);
    expect(JSON.stringify(current)).toBe(snapshot);
  });
});
