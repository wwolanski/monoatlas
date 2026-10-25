import { Theme } from "@radix-ui/themes";
import { createSeedDesign, createSeedProject, resolveArchitecturePolicyModel, resolveRuleApplications } from "@repoatlas/analyzer/architecture";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConfigurationDecisionPreview } from "@web/features/seed-design/ui/components/configuration/configuration-decision-preview.js";
import { ConfigurationPolicyEffects } from "@web/features/seed-design/ui/components/configuration/configuration-policy-effects.js";
import { ConfigurationRuleApplication } from "@web/features/seed-design/ui/components/configuration/configuration-rule-application.js";

const atomicRules = ["BOUNDARY-031", "PURITY-001", "PURITY-002"];
const cases = [
  { decision: "state-selectors", owner: "orders", effect: "client-state-selectors", label: "State selectors", module: "client-state" },
  { decision: "ui-state-selectors", owner: "orders", effect: "ui-state-selectors", label: "UI state selectors", module: "ui-state" },
  { decision: "global-state-selectors", owner: "repository", effect: "global-state-selectors", label: "Global state selectors", module: "global-state" },
];

function projectFor(decision: string, value: string) {
  const scope = decision === "global-state-selectors" ? { decisions: { [decision]: value } } : { features: { orders: { decisions: { [decision]: value } } } };
  return createSeedProject(createSeedDesign({ architecture: { extensions: { "client-state": true, "ui-state": true, "global-state": true }, ...scope }, featureNames: ["orders", "billing"] }));
}

function uiStateProject(decisions: Record<string, string>) {
  return createSeedProject(createSeedDesign({
    architecture: { features: { orders: { extensions: { "ui-state": true }, decisions } } },
    featureNames: ["orders"],
  }));
}

function showPolicy(decision: string, owner: string, value: string) {
  const project = projectFor(decision, value);
  const effects = resolveArchitecturePolicyModel({ references: project.references }).effects.filter((effect) => effect.owner === owner && effect.origins.some((origin) => origin.decision.id === decision));
  render(<Theme><ConfigurationPolicyEffects decisionId={decision} owner={owner} project={project} effects={effects} /></Theme>);
  return project;
}

describe("atomic selector decisions in configuration", () => {
  it.each(cases)("shows the three rule families and effective scope for $decision", ({ decision, owner, effect, module }) => {
    showPolicy(decision, owner, "directory");
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Linked checks/ }), { button: 0 });
    const checks = screen.getByRole("tabpanel", { name: /^Linked checks/ });
    for (const rule of atomicRules) expect(within(checks).getByText(rule, { exact: true })).toBeVisible();
    expect(checks).not.toHaveTextContent("ARCH-029");
    expect(within(checks).getAllByText("BOUNDARY", { exact: true })).toHaveLength(1);
    expect(within(checks).getAllByText("PURITY", { exact: true })).toHaveLength(2);
    expect(within(checks).getAllByText(`${owner === "repository" ? "repository" : "feature"}: ${owner}`, { exact: true }).length).toBeGreaterThanOrEqual(3);
    expect(within(checks).getAllByText(effect, { exact: true }).length).toBeGreaterThanOrEqual(3);
    expect(checks).toHaveTextContent("Applicable · Enabled · error · Not run");
    expect(checks).toHaveTextContent("checks not run · no pass result");
    expect(checks).not.toHaveTextContent("passed");
    expect(checks).not.toHaveTextContent("feature: billing");
    const apps = resolveRuleApplications({ references: projectFor(decision, "directory").references }).applications.filter((application) => atomicRules.includes(application.ruleId) && application.target.id === effect && application.owner === owner);
    expect(apps).toHaveLength(3);
    expect(apps.every((application) => application.target.module === module)).toBe(true);
  });

  it.each(cases)("keeps beside-state links out of scope without a pass result for $decision", ({ decision, owner }) => {
    showPolicy(decision, owner, "colocated");
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Linked checks/ }), { button: 0 });
    const checks = screen.getByRole("tabpanel", { name: /^Linked checks/ });
    expect(screen.getByRole("tab", { name: /^Linked checks/ })).toHaveTextContent(/Linked checks\s*0/);
    expect(within(checks).getByRole("region", { name: "Applied requirements" })).toHaveTextContent("No active requirements");
    for (const rule of atomicRules) expect(within(checks).getByText(rule, { exact: true })).not.toBeVisible();
    fireEvent.click(within(checks).getByText(/^Inactive or unresolved references/));
    for (const rule of atomicRules) expect(within(checks).getByText(rule, { exact: true })).toBeVisible();
    expect(within(checks).getAllByText("Policy conditions do not activate this requirement in this scope.").length).toBeGreaterThanOrEqual(3);
    expect(checks).not.toHaveTextContent("Applicable ·");
    expect(checks).not.toHaveTextContent("passed");
  });

  it.each(cases)("previews new requirements without changing the design for $decision", ({ decision, owner, effect }) => {
    const project = projectFor(decision, "colocated");
    const before = JSON.stringify(project);
    render(<Theme><ConfigurationDecisionPreview decisionId={decision} owner={owner} project={project} /></Theme>);
    const proposal = screen.getByRole("combobox", { name: "Proposed choice" });
    fireEvent.change(proposal, { target: { value: "directory" } });
    expect(screen.getByRole("status")).toHaveTextContent("Proposal ready · requirements changed");
    const enabled = screen.getByRole("region", { name: "Enable requirements" });
    for (const rule of atomicRules) expect(within(enabled).getByText(rule, { exact: true })).toBeVisible();
    expect(within(enabled).getAllByText(effect, { exact: true }).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole("region", { name: "Configuration diff" })).toHaveTextContent(decision);
    expect(screen.getByText(/rule controls · \d+ rule applications changed/)).toBeVisible();
    expect(screen.getByText(/configuration not written · checks not run · no pass result/)).toBeVisible();
    expect(JSON.stringify(project)).toBe(before);
    fireEvent.change(proposal, { target: { value: "colocated" } });
    expect(screen.getByRole("region", { name: "Enable requirements" })).toHaveTextContent("0 applications");
    expect(screen.getByRole("region", { name: "Disable requirements" })).toHaveTextContent("0 applications");
  });

  it.each(cases)("previews disabled requirements for $decision", ({ decision, owner }) => {
    const project = projectFor(decision, "directory");
    render(<Theme><ConfigurationDecisionPreview decisionId={decision} owner={owner} project={project} /></Theme>);
    fireEvent.change(screen.getByRole("combobox", { name: "Proposed choice" }), { target: { value: "colocated" } });
    const disabled = screen.getByRole("region", { name: "Disable requirements" });
    for (const rule of atomicRules) expect(within(disabled).getByText(rule, { exact: true })).toBeVisible();
    expect(screen.getByRole("region", { name: "Configuration diff" })).toHaveTextContent('"directory" → "colocated"');
  });

  it("shows disabled controls independently from architecture applicability", () => {
    const project = projectFor("state-selectors", "directory");
    const application = resolveRuleApplications({ references: project.references, rules: { "PURITY-001": { enabled: false, severity: "warning" } } }).applications.find((entry) => entry.ruleId === "PURITY-001" && entry.owner === "orders" && entry.target.id === "client-state-selectors");
    expect(application).toBeDefined();
    render(<ConfigurationRuleApplication application={application!} />);
    expect(screen.getByText("Applicable · Disabled · warning · Not run")).toBeVisible();
  });

  it("changes only the raw-write prohibition when actions changes to direct", () => {
    const project = uiStateProject({ "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" });
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-state-access" owner="orders" project={project} /></Theme>);
    fireEvent.change(screen.getByRole("combobox", { name: "Proposed choice" }), { target: { value: "direct" } });
    const disabled = screen.getByRole("region", { name: "Disable requirements" });
    expect(within(disabled).getByText("STATE-009", { exact: true })).toBeVisible();
    expect(within(disabled).queryByText("STATE-006", { exact: true })).toBeNull();
    expect(within(disabled).queryByText("STATE-007", { exact: true })).toBeNull();
    expect(screen.getByText(/requirements changed/)).toBeVisible();
  });

  it("enables the own-selector requirement with directory", () => {
    const project = uiStateProject({ "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "colocated" });
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-state-selectors" owner="orders" project={project} /></Theme>);
    fireEvent.change(screen.getByRole("combobox", { name: "Proposed choice" }), { target: { value: "directory" } });
    const enabled = screen.getByRole("region", { name: "Enable requirements" });
    for (const rule of atomicRules) expect(within(enabled).getByText(rule, { exact: true })).toBeVisible();
    expect(within(enabled).queryByText("STATE-009", { exact: true })).toBeNull();
  });

  it("enables only the presentation-hook state prohibition for components only", () => {
    const project = uiStateProject({ "ui-local-state": "components-and-hooks" });
    render(<Theme><ConfigurationDecisionPreview decisionId="ui-local-state" owner="orders" project={project} /></Theme>);
    fireEvent.change(screen.getByRole("combobox", { name: "Proposed choice" }), { target: { value: "components" } });
    const enabled = screen.getByRole("region", { name: "Enable requirements" });
    expect(within(enabled).getByText("STATE-012", { exact: true })).toBeVisible();
    expect(within(enabled).queryByText("STATE-011", { exact: true })).toBeNull();
  });

  it("keeps raw-write and own-selector controls independent", () => {
    const project = uiStateProject({ "ui-state-engine": "zustand", "ui-state-binding": "hooks", "ui-state-access": "actions", "ui-state-selectors": "directory" });
    const applications = resolveRuleApplications({ references: project.references, rules: {
      "STATE-009": { enabled: false, severity: "warning" },
      "STATE-010": { enabled: true, severity: "info" },
    } }).applications.filter(({ ruleId, owner }) => owner === "orders" && ["STATE-009", "STATE-010"].includes(ruleId));
    const byRule = new Map(applications.map((application) => [application.ruleId, application]));
    expect([...byRule.keys()].sort()).toEqual(["STATE-009", "STATE-010"]);
    render(<div>{[...byRule.values()].map((application) => <ConfigurationRuleApplication key={application.id} application={application} />)}</div>);
    expect(screen.getByText("Applicable · Disabled · warning · Not run")).toBeVisible();
    expect(screen.getByText("Applicable · Enabled · info · Not run")).toBeVisible();
  });
});
