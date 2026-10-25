import { describe, expect, it } from "vitest";
import { previewArchitectureDecision, reconcileArchitectureDecision } from "@repoatlas/analyzer/architecture";

describe("decision preview", () => {
  it("enables a declared requirement without changing its disabled control or another owner", () => {
    const architecture = { features: {
      orders: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } },
      billing: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } },
    } };
    const before = structuredClone(architecture);
    const preview = previewArchitectureDecision({ architecture, featureName: "orders", decision: "ui-state-selectors", value: "directory", rules: { "BOUNDARY-031": { enabled: false } } });
    expect(preview).toMatchObject({ apiVersion: "repoatlas.decision-preview/v1", status: "ready", outcome: "requirements-changed", execution: { status: "not-run" },
      request: { owner: "orders", before: "colocated", after: "directory" } });
    expect(preview.configurationChanges).toEqual([{ path: "architecture.features.orders.decisions.ui-state-selectors", operation: "replace",
      before: "colocated", after: "directory", requested: true, reason: "Requested decision choice." }]);
    expect(preview.applications.enable).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-031", owner: "orders", controls: expect.objectContaining({ enabled: false }), execution: { status: "not-run" } }));
    expect([...preview.applications.enable, ...preview.applications.disable, ...preview.applications.change].every((entry) => (entry.after ?? entry).owner !== "billing")).toBe(true);
    expect(architecture).toEqual(before);
  });

  it("proposes exact accompanying choices and uses the same reconciliation as the editor", () => {
    const input = { architecture: { features: { orders: { decisions: { "ui-model": "directory", "ui-model-mappers": "directory", "ui-model-formatters": "directory" } } } },
      featureName: "orders", decision: "ui-model", value: "colocated" };
    const preview = previewArchitectureDecision(input);
    expect(preview.status).toBe("ready");
    expect(preview.configurationChanges.map(({ path, before, after, requested }) => ({ path, before, after, requested }))).toEqual([
      { path: "architecture.features.orders.decisions.ui-model", before: "directory", after: "colocated", requested: true },
      { path: "architecture.features.orders.decisions.ui-model-formatters", before: "directory", after: "colocated", requested: false },
      { path: "architecture.features.orders.decisions.ui-model-mappers", before: "directory", after: "colocated", requested: false },
    ]);
    expect(reconcileArchitectureDecision(input).candidate).toEqual(preview.candidate);
    expect(preview.applications.change).toContainEqual(expect.objectContaining({ ruleId: "ARCH-034" }));
  });

  it("reports origins-only when an explicit choice repeats the inherited value", () => {
    const preview = previewArchitectureDecision({ architecture: {}, featureName: "orders", decision: "ui-model", value: "colocated" });
    expect(preview.outcome).toBe("origins-only");
    expect(preview.applications.enable).toEqual([]);
    expect(preview.applications.disable).toEqual([]);
    expect(preview.applications.change).toEqual([]);
    expect(preview.applications.originsOnly).not.toEqual([]);
  });

  it("distinguishes unchanged, configuration-only and unresolved input", () => {
    const architecture = { features: { orders: { decisions: { "ui-model": "colocated" } } } };
    const unchanged = previewArchitectureDecision({ architecture, featureName: "orders", decision: "ui-model", value: "colocated" });
    expect(unchanged.outcome).toBe("unchanged");
    const configurationOnly = previewArchitectureDecision({ architecture: {}, featureName: "orders", decision: "use-case-organization", value: "read-write" });
    expect(configurationOnly.outcome).toBe("config-only");
    expect(configurationOnly.applications.enable).toEqual([]);
    expect(configurationOnly.applications.disable).toEqual([]);
    expect(configurationOnly.applications.change).toEqual([]);
    expect(configurationOnly.consequences.structure.length).toBeGreaterThan(0);
    const noOwner = previewArchitectureDecision({ architecture: {}, decision: "ui-hooks", value: "directory" });
    expect(noOwner).toMatchObject({ status: "unresolved", outcome: "unresolved", candidate: null, applications: null,
      conflicts: [{ code: "feature-required", message: expect.any(String) }] });
  });

  it("returns alternatives for an ambiguous dependent engine instead of choosing by order", () => {
    const preview = previewArchitectureDecision({ architecture: { extensions: { "ui-state": true } }, featureName: "orders", decision: "ui-state-binding", value: "direct" });
    expect(preview).toMatchObject({ status: "unresolved", outcome: "unresolved", candidate: null,
      conflicts: expect.arrayContaining([expect.objectContaining({ decision: "ui-state-engine", choices: ["custom", "zustand"] })]) });
  });

  it("includes a catalog/config fingerprint and rejects a stale proposal", () => {
    const input = { architecture: {}, featureName: "orders", decision: "ui-model", value: "directory" };
    const preview = previewArchitectureDecision(input);
    const stale = previewArchitectureDecision({ ...input, rules: { "ARCH-034": { enabled: false } }, expectedFingerprint: preview.request.fingerprint });
    expect(stale).toMatchObject({ status: "unresolved", candidate: null, conflicts: [{ code: "stale-preview", message: expect.any(String) }] });
  });

  it("resolves a repository decision across every feature owner", () => {
    const input = { architecture: { extensions: { "global-state": true }, decisions: { "global-state-engine": "zustand", "global-state-binding": "direct", "global-state-access": "direct", "global-state-subscriptions": "atomic" }, features: { orders: {}, billing: {} } },
      featureName: "orders", decision: "global-state-engine", value: "react" };
    const preview = previewArchitectureDecision(input);
    expect(preview.status).toBe("ready");
    expect(preview.request.owner).toBe("repository");
    expect(preview.configurationChanges.map(({ path }) => path)).toEqual([
      "architecture.decisions.global-state-access", "architecture.decisions.global-state-binding", "architecture.decisions.global-state-engine", "architecture.decisions.global-state-subscriptions",
    ]);
    expect(preview.candidate.features).toEqual({ orders: {}, billing: {} });
    expect(preview.validations.enable).toEqual([]);
    expect(preview.requirements.unchanged.every((entry) => (entry.after ?? entry.before ?? entry).kind === "rule")).toBe(true);
    expect(preview.counts.validations).toEqual({ controls: 0, applications: 0 });
  });
});
