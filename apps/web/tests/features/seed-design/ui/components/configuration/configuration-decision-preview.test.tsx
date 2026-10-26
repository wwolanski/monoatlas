import { Theme } from "@radix-ui/themes";
import { createSeedDesign, createSeedProject, previewArchitectureDecision, resolveArchitecturePolicyModel, resolveRuleApplications } from "@repoatlas/analyzer/architecture";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import { policyCheckRows } from "@web/features/seed-design/ui/model/policy-check-presentation.js";
import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

import type { ArchitectureInput, SeedProject } from "@repoatlas/analyzer/architecture";

const atomicRules = ["BOUNDARY-031", "PURITY-001", "PURITY-002"];
const cases = [
  { decision: "state-selectors", owner: "orders" },
  { decision: "ui-state-selectors", owner: "orders" },
  { decision: "global-state-selectors", owner: "repository" },
];
const projectFor = (architecture: ArchitectureInput) => createSeedProject(createSeedDesign({ architecture, featureNames: ["orders", "billing"] }));
function selectorProject(decision: string, value: string) {
  return projectFor({ extensions: { "client-state": true, "ui-state": true, "global-state": true },
    ...(decision.startsWith("global") ? { decisions: { [decision]: value } } : { features: { orders: { decisions: { [decision]: value } } } }) });
}
function showPolicy(project: SeedProject, decisionId: string, owner = "orders") {
  const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision.id === decisionId));
  return render(<Theme><ConfigurationPolicyEffects decisionId={decisionId} owner={owner} project={project} effects={effects} /></Theme>);
}
const checks = () => screen.getByRole("tabpanel", { name: /^Linked checks/ });
const check = (id: string) => within(checks()).getByText(id, { exact: true }).closest("li")!;
const choose = (label: string) => fireEvent.click(screen.getByRole("radio", { name: label, exact: true }));
const openChecks = () => fireEvent.mouseDown(screen.getByRole("tab", { name: /^Linked checks/ }), { button: 0 });

describe("choice requirements in configuration", () => {
  it.each(cases)("shows active checks once without technical status noise for $decision", ({ decision, owner }) => {
    showPolicy(selectorProject(decision, "directory"), decision, owner);
    openChecks();
    for (const rule of atomicRules) {
      expect(check(rule)).toHaveAttribute("data-state", "active");
      expect(within(check(rule)).getByLabelText("Required")).toBeInTheDocument();
    }
    expect(checks()).not.toHaveTextContent(/Applicable|Enabled|Not run|passed|feature: billing/);
    expect(screen.queryByRole("tab", { name: "Preview change" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Proposed choice" })).not.toBeInTheDocument();
  });

  it.each(cases)("keeps inactive checks visible and muted for $decision", ({ decision, owner }) => {
    showPolicy(selectorProject(decision, "colocated"), decision, owner);
    openChecks();
    expect(screen.getByRole("tab", { name: /^Linked checks/ })).toHaveTextContent(/Linked checks\s*0/);
    for (const rule of atomicRules) {
      expect(check(rule)).toBeVisible();
      expect(check(rule)).toHaveAttribute("data-state", "inactive");
      expect(within(check(rule)).getByText("Not required for this choice.")).toBeVisible();
    }
    expect(checks()).not.toHaveTextContent("Inactive or unresolved references");
  });

  it.each(cases)("previews activation in the same list and preserves the design for $decision", ({ decision, owner }) => {
    const project = selectorProject(decision, "colocated");
    const before = JSON.stringify(project);
    showPolicy(project, decision, owner);
    choose("Selectors directory");
    expect(screen.getByRole("status")).toHaveTextContent("PreviewConfiguration unchanged");
    for (const rule of atomicRules) {
      expect(check(rule)).toHaveAttribute("data-state", "active");
      expect(within(check(rule)).getByText("New requirement for this choice")).toBeVisible();
      expect(within(checks()).getAllByText(rule, { exact: true })).toHaveLength(1);
    }
    expect(screen.queryByText("Enable requirements")).not.toBeInTheDocument();
    expect(JSON.stringify(project)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "Back to current" }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    for (const rule of atomicRules) expect(check(rule)).toHaveAttribute("data-state", "inactive");
  });

  it.each(cases)("shows deactivation on the same rows for $decision", ({ decision, owner }) => {
    showPolicy(selectorProject(decision, "directory"), decision, owner);
    choose("Beside state");
    for (const rule of atomicRules) {
      expect(check(rule)).toHaveAttribute("data-state", "inactive");
      expect(within(check(rule)).getByText("No longer required for this choice")).toBeVisible();
    }
  });

  it("changes only the raw-write prohibition when actions changes to direct", () => {
    const project = projectFor({ features: { orders: { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions" } } } });
    showPolicy(project, "ui-state-access");
    choose("Direct API");
    expect(check("STATE-009")).toHaveAttribute("data-state", "inactive");
    expect(check("STATE-009")).toHaveTextContent("No longer required for this choice");
    expect(within(checks()).getAllByText("No longer required for this choice")).toHaveLength(1);
  });

  it("changes only presentation-hook ownership for components only", () => {
    const project = projectFor({ features: { orders: { decisions: { "ui-local-state": "components-and-hooks" } } } });
    showPolicy(project, "ui-local-state");
    choose("Components only");
    expect(check("STATE-012")).toHaveTextContent("New requirement for this choice");
    expect(within(checks()).queryByText("STATE-011", { exact: true })).not.toBeInTheDocument();
    expect(within(checks()).getAllByText("STATE-012", { exact: true })).toHaveLength(1);
  });

  it("shows actual mapper parameter and path differences without duplicate unresolved rows", () => {
    const project = projectFor({ features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "directory" } } } });
    showPolicy(project, "ui-model-mappers");
    choose("Beside models");
    for (const rule of ["PURITY-002", "BOUNDARY-033", "PLACEMENT-002"]) {
      const row = check(rule);
      expect(within(checks()).getAllByText(rule, { exact: true })).toHaveLength(1);
      expect(within(row).getByLabelText("Changed parameters")).toHaveTextContent("Mapper directory → Beside models");
      expect(within(row).getByLabelText("Changed locations")).toHaveTextContent("ui/model/mappers");
    }
    expect(checks()).not.toHaveTextContent(/Unresolved applications|Before|After|Applicable|Enabled|Not run/);
  });



  it("keeps a purity row's explanation with its shown target instead of unrelated selector policies", () => {
    const project = projectFor({ extensions: { "ui-state": true }, features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "colocated" } } } });
    const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === "orders" && effect.origins.some((origin) => origin.decision.id === "ui-model-mappers"));
    const applications = resolveRuleApplications({ references: project.references }).applications;
    const preview = previewArchitectureDecision({ architecture: project.architecture, featureName: "orders", decision: "ui-model-mappers", value: "directory" });
    const row = policyCheckRows(applications, effects, preview).find(({ rule }) => rule === "PURITY-002")!;
    expect(row.effects.map(({ definitionId }) => definitionId)).toEqual(["ui-model-input-purity"]);
    expect(row.effects.some(({ definitionId }) => definitionId.includes("selectors"))).toBe(false);
  });

  it("retains the coverage explanation when a candidate removes an old effect", () => {
    const project = projectFor({ features: { orders: { decisions: { "ui-local-state": "components" } } } });
    const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === "orders" && effect.definitionId === "ui-hook-local-state");
    const applications = resolveRuleApplications({ references: project.references }).applications.filter((application) => application.ruleId === "STATE-012" && application.owner === "orders");
    const proposal = previewArchitectureDecision({ architecture: project.architecture, featureName: "orders", decision: "ui-local-state", value: "components-and-hooks" });
    const rows = policyCheckRows(applications, effects, { ...proposal, candidateModel: { applications: [], effects: [] } });
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe("inactive");
    expect(rows[0].effects[0].checks[0].limitations).toMatch(/recognized React state APIs/);
  });

  it("distinguishes disabled execution and unknown activation without suggesting success", () => {
    const project = selectorProject("state-selectors", "directory");
    const application = resolveRuleApplications({ references: project.references }).applications.find((entry) => entry.ruleId === "PURITY-001" && entry.owner === "orders")!;
    render(<ConfigurationRuleApplication application={{ ...application, applicability: "unknown", controls: { ...application.controls, enabled: false } }} />);
    expect(screen.getByText("Disabled in configuration.")).toBeVisible();
    expect(screen.getByText(/More configuration is needed/)).toBeVisible();
    expect(screen.queryByText(/passed|Not run|Applicable/)).not.toBeInTheDocument();
  });
});
