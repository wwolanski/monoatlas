import { describe, expect, it } from "vitest";

import { compareArchitectureContracts } from "#src/features/changes/composition/decision-preview.js";
import { type ArchitectureContractChangeRequest, type ArchitectureInput, type ExplicitArchitecture, compareArchitectureChange, createReferenceArchitecture, materializeArchitecture } from "@monoatlas/analyzer/architecture";


const preset = (name: string) => ({ presets: { "backend-integration": { preset: name, version: 1 } } });
const contract = {
  architecture: materializeArchitecture({ version: 2, layers: { infrastructure: "adapters" }, extensions: { "backend-integration": true },
    features: { orders: preset("simple"), billing: preset("standard") } }, { featureNames: ["orders", "billing"] })!,
};

describe("browser-safe change comparison", () => {
  it("compares local explicit/effective choices and preserves sibling contracts and roles", () => {
    const before = structuredClone(contract);
    const billing = createReferenceArchitecture({ architecture: contract.architecture as ArchitectureInput, featureName: "billing" });
    const result = compareArchitectureChange({ contract, change: { kind: "organize-api", feature: "orders", ...preset("advanced") } });
    expect(result.apiVersion).toBe("monoatlas.architecture-change/v3");
    expect(result.choices.explicit).toContainEqual({ field: "architecture.features.orders.presets.backend-integration.preset", before: "simple", after: "advanced" });
    expect(result.choices.effective).toContainEqual(expect.objectContaining({ id: "api-operations",
      after: expect.objectContaining({ value: "read-write", module: "backend-integration", scope: "feature", owner: "orders", source: "feature" }) }));
    expect(result.boundaries).toContainEqual(expect.objectContaining({ path: "src/features/orders/adapters/api/read", before: null,
      after: expect.objectContaining({ role: "infrastructure", presence: "optional" }) }));
    expect(result.boundaries.every((entry) => entry.path.startsWith("src/features/orders/"))).toBe(true);
    const nextBilling = createReferenceArchitecture({ architecture: result.targetContract.architecture as ArchitectureInput, featureName: "billing" });
    for (const key of ["nodes", "decisionRecord", "extensionRecord", "presetRecord", "policyBindings", "flows"] as const) expect(nextBilling[key]).toEqual(billing[key]);
    expect(contract).toEqual(before);
    expect(result.policies.analysis).toBe("not-run");
  });

  it("preserves explicit deviations and supports removing one to restore the selected preset", () => {
    const current = structuredClone(contract);
    Object.assign(current.architecture.features.orders.presets["backend-integration"], { preset: "standard" });
    Object.assign(current.architecture.features.orders.decisions, { "api-contracts": "colocated" });
    const modified = compareArchitectureChange({ contract: current, change: { kind: "organize-api", feature: "orders", ...preset("advanced") } });
    expect(modified.choices.presets[0].after).toMatchObject({ status: "modified" });
    expect(modified.choices.effective.find((entry) => entry.id === "api-contracts")?.after?.value).toBe("colocated");
    expect(modified.choices.effective.find((entry) => entry.id === "api-operations")?.after?.value).toBe("read-write");
    const inherited = compareArchitectureChange({ contract: current, change: { kind: "organize-api", feature: "orders", ...preset("advanced"), decisions: { "api-contracts": null } } });
    expect(inherited.choices.presets[0].after).toMatchObject({ status: "exact" });
    expect(inherited.choices.effective.find((entry) => entry.id === "api-contracts")?.after?.value).toBe("dto");
    expect(inherited.choices.effective.find((entry) => entry.id === "api-operations")?.after?.value).toBe("read-write");
  });

  it("materializes complete explicit choices when adding a feature", () => {
    const result = compareArchitectureChange({ contract, change: { kind: "add-feature", feature: "reports" } });
    expect((result.targetContract.architecture as ExplicitArchitecture).features.orders).toEqual(contract.architecture.features.orders);
    expect((result.targetContract.architecture as ExplicitArchitecture).features.billing).toEqual(contract.architecture.features.billing);
    expect(Object.keys((result.targetContract.architecture as ExplicitArchitecture).features.reports.extensions).sort()).toEqual(
      Object.keys(contract.architecture.features.orders.extensions).sort());
    expect(Object.keys((result.targetContract.architecture as ExplicitArchitecture).features.reports.decisions).sort()).toEqual(
      Object.keys(contract.architecture.features.orders.decisions).sort());
    expect((result.targetContract.architecture as ExplicitArchitecture).features.reports.presets).toEqual({});
    expect(result.boundaries).toContainEqual(expect.objectContaining({ path: "src/features/reports", before: null }));
    expect(result.boundaries).toContainEqual(expect.objectContaining({
      path: "src/features/reports/index.ts", after: expect.objectContaining({ kind: "file", role: "public-api" }),
    }));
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
    expect(() => compareArchitectureChange({ contract, change: change as ArchitectureContractChangeRequest })).toThrow(TypeError);
  });

  it("distinguishes requested library selection from its accompanying extension changes", () => {
    const result = compareArchitectureChange({ contract, change: { kind: "configure-library", feature: "orders",
      decisions: { "server-cache-library": "tanstack-query" } } });
    expect(result.comparison.configurationChanges).toContainEqual(expect.objectContaining({
      path: "architecture.features.orders.decisions.server-cache-library", after: "tanstack-query", requested: true,
    }));
    expect(result.comparison.configurationChanges).toContainEqual(expect.objectContaining({
      path: "architecture.features.orders.extensions.server-cache", after: true, requested: false,
    }));
    expect(result.comparison.comparedOwners).toEqual(["billing", "orders", "repository"]);
  });

  it("derives an exact config diff for a structural-only contract comparison", () => {
    const before = { architecture: { features: { orders: { decisions: { "use-case-organization": "flat" } } } } };
    const after = { architecture: { features: { orders: { decisions: { "use-case-organization": "read-write" } } } } };
    const result = compareArchitectureContracts({ before, after });
    expect(result.outcome).toBe("config-only");
    expect(result.configurationChanges).toContainEqual(expect.objectContaining({
      path: "architecture.features.orders.decisions.use-case-organization", before: "flat", after: "read-write",
    }));
    expect(result.consequences.structure.length).toBeGreaterThan(0);
  });

  it("reports unknown operations without silently changing their intent", () => {
    const result = compareArchitectureChange({ contract, change: { kind: "split-business-function", feature: "orders" } });
    expect(result.supported).toBe(false);
    expect(result.change.kind).toBe("split-business-function");
    expect(result.targetContract).toEqual(contract);
  });
});
