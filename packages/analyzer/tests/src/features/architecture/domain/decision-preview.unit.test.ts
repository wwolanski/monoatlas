import { describe, expect, it } from "vitest";

import { previewArchitectureDecision, reconcileArchitectureDecision } from "@monoatlas/analyzer/architecture";

describe("decision preview", () => {
  it("returns complete candidate observations, including inactive checks and untouched owners", () => {
    const preview = previewArchitectureDecision({ architecture: { extensions: { "ui-state": true },
      features: { orders: { decisions: { "ui-state-selectors": "directory" } }, billing: { decisions: { "ui-state-selectors": "directory" } } } },
    featureName: "orders", decision: "ui-state-selectors", value: "colocated" });
    const selectors = preview.candidateModel!.applications.filter(({ ruleId, target }) => ruleId === "PURITY-002" && target.id === "ui-state-selectors");
    expect(selectors).toEqual(expect.arrayContaining([
      expect.objectContaining({ owner: "orders", applicability: "out-of-scope" }),
      expect.objectContaining({ owner: "billing", applicability: "applicable" }),
    ]));
    expect(preview.candidateModel!.effects).toContainEqual(expect.objectContaining({ definitionId: "ui-state-selectors", owner: "orders", parameters: expect.objectContaining({ placement: "colocated" }) }));
    expect(preview.candidateModel!.applications.every(({ execution }) => execution.status === "not-run")).toBe(true);
  });

  it("enables a declared requirement without changing its disabled control or another owner", () => {
    const architecture = { features: {
      orders: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } },
      billing: { extensions: { "ui-state": true }, decisions: { "ui-state-selectors": "colocated" } },
    } };
    const before = structuredClone(architecture);
    const preview = previewArchitectureDecision({ architecture, featureName: "orders", decision: "ui-state-selectors", value: "directory", rules: { "BOUNDARY-031": { enabled: false } } });
    expect(preview).toMatchObject({ apiVersion: "monoatlas.decision-preview/v1", status: "ready", outcome: "requirements-changed", execution: { status: "not-run" },
      request: { owner: "orders", before: "colocated", after: "directory" } });
    expect(preview.configurationChanges).toEqual([{ path: "architecture.features.orders.decisions.ui-state-selectors", operation: "replace",
      before: "colocated", after: "directory", requested: true, reason: "Requested decision choice." }]);
    expect(preview.applications!.enable).toContainEqual(expect.objectContaining({ ruleId: "BOUNDARY-031", owner: "orders", controls: expect.objectContaining({ enabled: false }), execution: { status: "not-run" } }));
    expect([...preview.applications!.enable, ...preview.applications!.disable, ...preview.applications!.change].every((entry) => ("after" in entry ? entry.after : entry)!.owner !== "billing")).toBe(true);
    expect(architecture).toEqual(before);
  });

  it("disables only the raw-write prohibition for the selected owner when actions becomes direct", () => {
    const preview = previewArchitectureDecision({ architecture: { extensions: { "client-state": true },
      decisions: { "state-engine": "zustand", "state-binding": "direct", "state-access": "actions" },
      features: { orders: {}, billing: {} } }, featureName: "orders", decision: "state-access", value: "direct" });
    expect(preview.status).toBe("ready");
    expect(preview.requirements!.disable.map(({ ruleId, owner }) => ({ ruleId, owner })))
      .toEqual([{ ruleId: "STATE-009", owner: "orders" }]);
    expect(preview.requirements!.enable).toEqual([]);
    expect(preview.requirements!.change).toEqual([]);
    expect(preview.requirements!.unchanged).toContainEqual(expect.objectContaining({
      ruleId: "STATE-009", before: expect.objectContaining({ owner: "billing", applicability: "applicable" }),
      after: expect.objectContaining({ owner: "billing", applicability: "applicable" }),
    }));
  });

  it("keeps BOUNDARY-027 on store owners but outside workflow-state preview", () => {
    const preview = previewArchitectureDecision({
      architecture: {
        extensions: { "client-state": true, "ui-state": true, "workflow-state": true },
        decisions: {
          "state-engine": "zustand", "state-binding": "direct", "state-access": "direct",
          "ui-state-engine": "zustand", "ui-state-binding": "direct", "ui-state-access": "direct",
          "workflow-engine": "custom",
        },
        features: { orders: {} },
      },
      featureName: "orders", decision: "workflow-engine", value: "xstate",
    });
    const remoteCacheApplications = preview.candidateModel!.applications.filter(({ ruleId }) => ruleId === "BOUNDARY-027");

    expect(remoteCacheApplications).not.toContainEqual(expect.objectContaining({ target: expect.objectContaining({ id: "workflow-state-engine" }) }));
    expect(remoteCacheApplications).toEqual(expect.arrayContaining([
      expect.objectContaining({ target: expect.objectContaining({ id: "client-state-engine" }), applicability: "applicable" }),
      expect.objectContaining({ target: expect.objectContaining({ id: "ui-state-engine" }), applicability: "applicable" }),
    ]));
    expect(preview.requirements!.unchanged).toEqual(expect.arrayContaining([
      expect.objectContaining({
        ruleId: "BOUNDARY-027",
        before: expect.objectContaining({ owner: "orders", target: expect.objectContaining({ id: "client-state-engine" }), applicability: "applicable" }),
        after: expect.objectContaining({ owner: "orders", target: expect.objectContaining({ id: "client-state-engine" }), applicability: "applicable" }),
      }),
      expect.objectContaining({
        ruleId: "BOUNDARY-027",
        before: expect.objectContaining({ owner: "orders", target: expect.objectContaining({ id: "ui-state-engine" }), applicability: "applicable" }),
        after: expect.objectContaining({ owner: "orders", target: expect.objectContaining({ id: "ui-state-engine" }), applicability: "applicable" }),
      }),
    ]));
  });

  it("keeps STATE-011 unchanged when components-only activates STATE-012", () => {
    const preview = previewArchitectureDecision({
      architecture: { features: { orders: { decisions: {
        "ui-hooks": "directory", "ui-local-state": "components-and-hooks",
      } } } },
      featureName: "orders", decision: "ui-local-state", value: "components",
    });
    expect(preview.status).toBe("ready");
    expect(preview.applications!.enable).toContainEqual(expect.objectContaining({ ruleId: "STATE-012", owner: "orders" }));
    expect(preview.applications!.unresolved).toEqual([]);
    expect(preview.applications!.unchanged).toContainEqual(expect.objectContaining({ ruleId: "STATE-011" }));
    expect([...preview.applications!.enable, ...preview.applications!.disable, ...preview.applications!.change]
      .some(({ ruleId }) => ruleId === "STATE-011")).toBe(false);
  });

  it("keeps ZUSTAND-003 out of a selector-layout preview unless the target strategy is atomic", () => {
    const architecture = { features: { orders: { extensions: { "ui-state": true }, decisions: {
      "ui-state-engine": "zustand", "ui-state-subscriptions": "selected", "ui-state-selectors": "colocated",
    } } } };
    const selected = previewArchitectureDecision({ architecture, featureName: "orders",
      decision: "ui-state-selectors", value: "directory" });
    expect(selected.status).toBe("ready");
    expect([...selected.applications!.enable, ...selected.applications!.disable, ...selected.applications!.change]
      .some(({ ruleId }) => ruleId === "ZUSTAND-003")).toBe(false);

    const atomic = previewArchitectureDecision({ architecture: { ...architecture, features: { orders: {
      ...architecture.features.orders, decisions: { ...architecture.features.orders.decisions, "ui-state-subscriptions": "atomic" },
    } } }, featureName: "orders", decision: "ui-state-selectors", value: "directory" });
    expect([...atomic.applications!.enable, ...atomic.applications!.disable]
      .some(({ ruleId }) => ruleId === "ZUSTAND-003")).toBe(false);
    expect([...atomic.applications!.unchanged, ...atomic.applications!.change]
      .some((entry) => entry.ruleId === "ZUSTAND-003" && entry.before?.applicability === "applicable" && entry.after?.applicability === "applicable")).toBe(true);
    for (const ruleId of ["ZUSTAND-001", "ZUSTAND-002"]) {
      expect([...atomic.applications!.enable, ...atomic.applications!.unchanged, ...atomic.applications!.change]
        .some((entry) => entry.ruleId === ruleId && ("after" in entry ? entry.after ?? entry.before : entry)!.applicability === "applicable")).toBe(true);
    }

    const strategy = previewArchitectureDecision({ architecture, featureName: "orders",
      decision: "ui-state-subscriptions", value: "atomic" });
    expect(strategy.applications!.enable).toContainEqual(expect.objectContaining({ ruleId: "ZUSTAND-003", owner: "orders" }));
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
    expect(preview.applications!.change).toContainEqual(expect.objectContaining({ ruleId: "PLACEMENT-002" }));
  });

  it("reports origins-only when an explicit choice repeats the inherited value", () => {
    const preview = previewArchitectureDecision({ architecture: {}, featureName: "orders", decision: "ui-model", value: "colocated" });
    expect(preview.outcome).toBe("origins-only");
    expect(preview.applications!.enable).toEqual([]);
    expect(preview.applications!.disable).toEqual([]);
    expect(preview.applications!.change).toEqual([]);
    expect(preview.applications!.originsOnly).not.toEqual([]);
  });

  it("distinguishes unchanged, configuration-only and unresolved input", () => {
    const architecture = { features: { orders: { decisions: { "ui-model": "colocated" } } } };
    const unchanged = previewArchitectureDecision({ architecture, featureName: "orders", decision: "ui-model", value: "colocated" });
    expect(unchanged.outcome).toBe("unchanged");
    const configurationOnly = previewArchitectureDecision({ architecture: {}, featureName: "orders", decision: "use-case-organization", value: "read-write" });
    expect(configurationOnly.outcome).toBe("config-only");
    expect(configurationOnly.applications!.enable).toEqual([]);
    expect(configurationOnly.applications!.disable).toEqual([]);
    expect(configurationOnly.applications!.change).toEqual([]);
    expect(configurationOnly.consequences!.structure.length).toBeGreaterThan(0);
    const noOwner = previewArchitectureDecision({ architecture: {}, decision: "ui-hooks", value: "directory" });
    expect(noOwner).toMatchObject({ status: "unresolved", outcome: "unresolved", candidate: null, candidateModel: null, applications: null,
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
    const stale = previewArchitectureDecision({ ...input, rules: { "PLACEMENT-002": { enabled: false } }, expectedFingerprint: preview.request.fingerprint });
    expect(stale).toMatchObject({ status: "unresolved", candidate: null, candidateModel: null, conflicts: [{ code: "stale-preview", message: expect.any(String) }] });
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
    expect(preview.candidate!.features).toEqual({ orders: {}, billing: {} });
    expect(preview.validations!.enable).toEqual([]);
    expect(preview.requirements!.unchanged.every((entry) => {
      const requirement = entry.after ?? entry.before ?? entry;
      return "kind" in requirement && requirement.kind === "rule";
    })).toBe(true);
    expect(preview.counts!.validations).toEqual({ controls: 0, applications: 0 });
  });

  it("rejects an invalid current contract structurally and treats an owner edit as stale", () => {
    const invalid = previewArchitectureDecision({ architecture: { decisions: { "ui-model": "unknown" } },
      featureName: "orders", decision: "ui-model", value: "directory" });
    expect(invalid).toMatchObject({ status: "unresolved", outcome: "unresolved", candidate: null,
      conflicts: [expect.objectContaining({ code: "invalid-architecture" })] });
    const input = { architecture: {}, featureName: "orders", decision: "ui-model", value: "directory" };
    const preview = previewArchitectureDecision(input);
    expect(previewArchitectureDecision({ ...input, featureName: "billing", expectedFingerprint: preview.request.fingerprint }))
      .toMatchObject({ status: "unresolved", candidate: null, conflicts: [expect.objectContaining({ code: "stale-preview" })] });
    expect(previewArchitectureDecision({ ...input, featureName: "billing" }).request.owner).toBe("billing");
  });

});
