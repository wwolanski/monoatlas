import { describe, expect, it } from "vitest";
import { compareArchitectureChange, createReferenceArchitecture } from "@repoatlas/analyzer/architecture";

const preset = (name) => ({ presets: { "backend-integration": { preset: name, version: 1 } } });
const contract = {
  architecture: { version: 2, layers: { infrastructure: "adapters" }, extensions: { "backend-integration": true },
    features: { orders: preset("simple"), billing: preset("standard") } },
};

describe("browser-safe change comparison", () => {
  it("compares local explicit/effective choices and preserves sibling contracts and roles", () => {
    const before = structuredClone(contract);
    const billing = createReferenceArchitecture({ architecture: contract.architecture, featureName: "billing" });
    const result = compareArchitectureChange({ contract, change: { kind: "organize-api", feature: "orders", ...preset("advanced") } });
    expect(result.apiVersion).toBe("repoatlas.architecture-change/v1");
    expect(result.choices.explicit).toContainEqual({ field: "architecture.features.orders.presets.backend-integration.preset", before: "simple", after: "advanced" });
    expect(result.choices.effective).toContainEqual(expect.objectContaining({ id: "api-operations",
      after: expect.objectContaining({ value: "read-write", module: "backend-integration", scope: "feature", owner: "orders", source: "preset" }) }));
    expect(result.boundaries).toContainEqual(expect.objectContaining({ path: "src/features/orders/adapters/api/read", before: null,
      after: expect.objectContaining({ role: "infrastructure", presence: "required" }) }));
    expect(result.boundaries.every((entry) => entry.path.startsWith("src/features/orders/"))).toBe(true);
    const nextBilling = createReferenceArchitecture({ architecture: result.targetContract.architecture, featureName: "billing" });
    for (const key of ["nodes", "decisionRecord", "extensionRecord", "presetRecord", "policyBindings", "flows"]) expect(nextBilling[key]).toEqual(billing[key]);
    expect(contract).toEqual(before);
    expect(result.policies.analysis).toBe("not-run");
  });

  it("preserves explicit deviations and supports removing one to restore the selected preset", () => {
    const current = structuredClone(contract);
    current.architecture.features.orders.decisions = { "api-operations": "flat" };
    const modified = compareArchitectureChange({ contract: current, change: { kind: "organize-api", feature: "orders", ...preset("advanced") } });
    expect(modified.choices.presets[0].after).toMatchObject({ status: "modified" });
    expect(modified.choices.effective.find((entry) => entry.id === "api-operations").after.value).toBe("flat");
    const inherited = compareArchitectureChange({ contract: current, change: { kind: "organize-api", feature: "orders", ...preset("advanced"), decisions: { "api-operations": null } } });
    expect(inherited.choices.presets[0].after).toMatchObject({ status: "exact" });
    expect(inherited.choices.effective.find((entry) => entry.id === "api-operations").after.value).toBe("read-write");
  });

  it("does not materialize inherited defaults when adding a feature", () => {
    const result = compareArchitectureChange({ contract, change: { kind: "add-feature", feature: "reports" } });
    expect(result.targetContract).toEqual(contract);
    expect(result.choices.explicit).toEqual([]);
    expect(result.boundaries).toContainEqual(expect.objectContaining({ path: "src/features/reports", before: null }));
    expect(result.boundaries.find((entry) => entry.path.endsWith("gateway.ts"))).toMatchObject({
      after: expect.objectContaining({ kind: "file", presence: "optional", role: "infrastructure" }),
    });
  });

  it.each([
    { kind: "organize-api", feature: "orders", decisions: { "http-client": "feature" } },
    { kind: "add-feature", feature: "orders", decisions: { "http-client": null } },
    { kind: "add-feature", feature: "orders", decisions: { typo: null } },
    { kind: "add-feature", feature: "orders", extensions: { typo: null } },
    { kind: "add-feature", feature: "orders", presets: { typo: null } },
    { kind: "organize-api", feature: "orders", decisions: { "ui-hooks": "directory" } },
    { kind: "add-feature", feature: "../outside" },
    { kind: "add-feature", feature: "orders", command: "touch marker" },
    { kind: "organize-api", feature: "orders", presets: { "backend-integration": { preset: "advanced", version: 99 } } },
  ])("rejects invalid scope, version or executable fields: %j", (change) => {
    expect(() => compareArchitectureChange({ contract, change })).toThrow();
  });

  it("reports unknown operations without silently changing their intent", () => {
    const result = compareArchitectureChange({ contract, change: { kind: "split-business-function", feature: "orders" } });
    expect(result.supported).toBe(false);
    expect(result.change.kind).toBe("split-business-function");
    expect(result.targetContract).toEqual(contract);
  });
});
