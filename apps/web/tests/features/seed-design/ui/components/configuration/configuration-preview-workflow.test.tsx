import { Theme } from "@radix-ui/themes";
import { createSeedDesign, createSeedProject, resolveRuleApplications } from "@repoatlas/analyzer/architecture";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigurationDecisionPreview } from "@web/features/seed-design/ui/components/configuration/configuration-decision-preview.js";
import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

import type { ArchitectureInput } from "@repoatlas/analyzer/architecture";

const projectFor = (architecture: ArchitectureInput) => createSeedProject(createSeedDesign({ architecture, featureNames: ["orders", "billing"] }));
const select = (value: string) => fireEvent.change(screen.getByRole("combobox", { name: "Proposed choice" }), { target: { value } });

describe("configuration preview workflow", () => {
  it("recalculates a selected proposal when the design changes", () => {
    const before = projectFor({ features: { orders: { decisions: { "ui-model": "colocated" } } } });
    const after = projectFor({ features: { orders: { decisions: { "ui-model": "directory" } } } });
    const { rerender } = render(<Theme><ConfigurationDecisionPreview decisionId="ui-model" owner="orders" project={before} /></Theme>);
    select("directory");
    expect(screen.getByRole("status")).toHaveTextContent("requirements changed");
    expect(screen.getByRole("region", { name: "Configuration diff" })).toHaveTextContent('"colocated" → "directory"');
    rerender(<Theme><ConfigurationDecisionPreview decisionId="ui-model" owner="orders" project={after} /></Theme>);
    expect(screen.getByRole("combobox", { name: "Proposed choice" })).toHaveValue("directory");
    expect(screen.getByRole("status")).toHaveTextContent("unchanged");
    expect(screen.getByRole("region", { name: "Configuration diff" })).toHaveTextContent("No configuration changes.");
    expect(screen.getByText("No configuration or requirement changes.")).toBeVisible();
    expect(screen.getByRole("region", { name: "Changed requirements" })).toHaveTextContent("0 applications");
  });

  it("shows dependent decisions and changed contracts rather than disable/enable pairs", () => {
    const project = projectFor({ features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory" } } } });
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-model" owner="orders" project={project} /></Theme>);
    select("colocated");
    const diff = screen.getByRole("region", { name: "Configuration diff" });
    for (const decision of ["ui-model", "ui-model-mappers", "ui-model-formatters"]) expect(within(diff).getByText(`architecture.features.orders.decisions.${decision}`)).toBeVisible();
    expect(within(diff).getAllByText(/Required consequence/)).toHaveLength(2);
    expect(screen.getByRole("region", { name: "Changed requirements" })).toHaveTextContent("PLACEMENT-002");
    expect(screen.getByRole("region", { name: "Enable requirements" })).not.toHaveTextContent("PLACEMENT-002");
    expect(screen.getByRole("region", { name: "Disable requirements" })).not.toHaveTextContent("PLACEMENT-002");
  });

  it("explains an ambiguous candidate with available choices", () => {
    const project = projectFor({ extensions: { "ui-state": true } });
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-state-binding" owner="orders" project={project} /></Theme>);
    select("direct");
    expect(screen.getByRole("status")).toHaveTextContent("Proposal unresolved · unresolved");
    expect(screen.getByRole("list", { name: "Proposal conflicts" })).toHaveTextContent("Select a compatible ui-state-engine option.");
    expect(screen.getByText("Available choices: custom, zustand")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Enable requirements" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /apply/i })).not.toBeInTheDocument();
  });

  it("shows origin changes separately without disabling the requirement", () => {
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-model" owner="orders" project={projectFor({})} /></Theme>);
    select("colocated");
    expect(screen.getByRole("status")).toHaveTextContent("origins only");
    expect(screen.getByRole("region", { name: "Enable requirements" })).toHaveTextContent("0 applications");
    expect(screen.getByRole("region", { name: "Disable requirements" })).toHaveTextContent("0 applications");
    const origins = screen.getByRole("region", { name: "Origins-only changes" });
    expect(origins).toHaveTextContent("PLACEMENT-002");
    const detail = within(origins).getAllByText(/PLACEMENT-002/)[0];
    fireEvent.click(detail);
    expect(within(detail.closest("details")!).getByRole("heading", { name: "Before" })).toBeVisible();
    expect(within(detail.closest("details")!).getByRole("heading", { name: "After" })).toBeVisible();
  });

  it("includes all owners and accompanying choices for a repository change", () => {
    const project = projectFor({ extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand", "global-state-binding": "direct", "global-state-access": "direct", "global-state-subscriptions": "atomic" } });
    render(<Theme><ConfigurationDecisionPreview decisionId="global-state-engine" owner="repository" project={project} /></Theme>);
    select("react");
    expect(screen.getByText(/Compared owners:/)).toHaveTextContent("billing, orders, repository");
    const diff = screen.getByRole("region", { name: "Configuration diff" });
    for (const decision of ["global-state-engine", "global-state-binding", "global-state-access", "global-state-subscriptions"]) expect(within(diff).getByText(`architecture.decisions.${decision}`)).toBeVisible();
    expect(within(diff).getAllByText(/Required consequence/)).toHaveLength(3);
    expect(screen.getByRole("region", { name: "Changed requirements" })).toHaveTextContent("repository");
  });

  it("distinguishes unknown activation and disabled execution from success", () => {
    const project = projectFor({ extensions: { "ui-state": true } });
    const application = resolveRuleApplications({ references: project.references }).applications.find((entry) => entry.ruleId === "PURITY-001" && entry.owner === "orders")!;
    render(<ConfigurationRuleApplication application={{ ...application, applicability: "unknown", controls: { ...application.controls, enabled: false } }} />);
    expect(screen.getByText("Unresolved · Disabled · error · Not run")).toBeVisible();
    expect(screen.getByText("Activation cannot be resolved from the available inputs.")).toBeVisible();
    expect(screen.getByText(/execution is disabled by the user control/)).toBeVisible();
    expect(screen.queryByText(/passed/i)).not.toBeInTheDocument();
  });
});
