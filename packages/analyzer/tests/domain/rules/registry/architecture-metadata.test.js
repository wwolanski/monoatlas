import { describe, expect, it } from "vitest";

import { lintMessageRegistry, inspectRule } from "@/domain/rules/registry/index.js";
import { defineMessage } from "@/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "@/domain/rules/registry/architecture-metadata.js";
import { getRuleArchitectureMetadata } from "@/composition/policy-effects.js";
import { architectureDecisionCatalog } from "@/domain/architecture/decisions.js";

const inspection = (id) => inspectRule(lintMessageRegistry, id);
const inventoryRuleIds = [
  ...Array.from({ length: 27 }, (_, index) => `ARCH-${String(index + 1).padStart(3, "0")}`),
  "BOUNDARY-026", "STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005",
  "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030", "STATE-006", "BOUNDARY-032",
  "STATE-007", "STATE-008", "STATE-009", "STATE-010", "ARCH-031", "STATE-011", "STATE-012", "STATE-013", "ARCH-033",
  "BOUNDARY-031", "PURITY-001", "PURITY-002",
  "STRUCTURE-001", "STRUCTURE-002", "IMPORT-001", "IMPORT-002",
  "TEST-001", "TEST-002", "TEST-003", "TEST-004",
  "TYPE-001", "TYPE-002", "TYPE-003", "TYPE-004", "TYPE-006", "TYPE-007",
  "DEPS-006", "DEPS-007",
  ...Array.from({ length: 7 }, (_, index) => `QUERY-${String(index + 1).padStart(3, "0")}`),
  "ZUSTAND-001", "ZUSTAND-002", "ZUSTAND-003",
  ...Array.from({ length: 8 }, (_, index) => `XSTATE-${String(index + 1).padStart(3, "0")}`),
  ...Array.from({ length: 16 }, (_, index) => `REACT-${String(index + 1).padStart(3, "0")}`),
  ...Array.from({ length: 17 }, (_, index) => `VITEST-${String(index + 1).padStart(3, "0")}`),
];

describe("M5 architecture inventory declarations", () => {
  it("adds an explicit unmapped reason while retaining and extending rule inputs", () => {
    const definition = defineMessage({
      code: "INVENTORY-TEST",
      summary: "Inventory fixture.",
      configuration: { inputs: [{ path: "paths.source", role: "scope", description: "Source root." }] },
      executors: [],
    });
    const mapped = withProjectionLimitation(definition, "No spatial evaluator is available.", [
      { path: "architecture", role: "profile", description: "Resolved architecture profile." },
    ]);

    expect(mapped.configuration.architecture).toEqual({
      status: "unmapped", effects: [], reason: "No spatial evaluator is available.",
    });
    expect(mapped.configuration.inputs.map(({ path }) => path)).toEqual(["paths.source", "architecture"]);
  });

  it("gives every inventoried rule an explicit projection status and reason", () => {
    for (const id of inventoryRuleIds) {
      const metadata = inspection(id).configuration.architecture;
      expect(metadata.reason, id).not.toMatch(/No architecture effects are mapped yet/);
      expect(metadata.status, id).toMatch(/^(declared|unmapped)$/);
      expect(Array.isArray(metadata.effects), id).toBe(true);
      if (metadata.status === "unmapped") expect(metadata.effects, id).toEqual([]);
      if (!id.startsWith("REACT-")) {
        const inputs = inspection(id).configuration.inputs;
        expect(inputs.length, id).toBeGreaterThan(0);
        for (const { path } of inputs) {
          const decision = path.match(/^architecture(?:\.features\.<feature>)?\.decisions\.([^.]+)$/)?.[1];
          if (decision) expect(architectureDecisionCatalog.decisions, `${id}: ${path}`).toHaveProperty(decision);
        }
      }
    }
  });

  it("exposes concrete integration and analysis-scope inputs through inspect-rule", () => {
    const cases = [
      ["ARCH-027", "architecture.features.<feature>.decisions.workflow-engine"],
      ["STATE-001", "architecture.features.<feature>.decisions.state-engine"],
      ["BOUNDARY-031", "architecture.features.<feature>.decisions.state-selectors"],
      ["PURITY-001", "architecture.features.<feature>.decisions.ui-state-selectors"],
      ["PURITY-002", "architecture.features.<feature>.decisions.ui-state-selectors"],
      ["STATE-009", "architecture.features.<feature>.decisions.state-access"],
      ["STATE-009", "architecture.features.<feature>.decisions.ui-state-access"],
      ["ARCH-031", "architecture.features.<feature>.decisions.ui-hooks"],
      ["STATE-012", "architecture.features.<feature>.decisions.ui-local-state"],
      ["ARCH-033", "architecture.features.<feature>.decisions.ui-model"],
      ["QUERY-001", "architecture.features.<feature>.decisions.server-cache-library"],
      ["ZUSTAND-001", "architecture.features.<feature>.decisions.state-subscriptions"],
      ["ZUSTAND-003", "paths.features"],
      ["ZUSTAND-003", "resolved store target and statePolicy.subscriptions"],
      ["XSTATE-001", "architecture.features.<feature>.decisions.workflow-engine"],
      ["DEPS-006", "architecture.features.<feature>.decisions.server-cache-library"],
      ["IMPORT-001", "paths.source"],
      ["TEST-003", "testing.client"],
      ["TYPE-001", "typeLocality.ignoredPrefixes"],
      ["VITEST-001", "testing.client.runner"],
    ];

    for (const [id, path] of cases) {
      expect(inspection(id).configuration.inputs.map((input) => input.path), id).toContain(path);
    }
  });

  it("keeps import and integration rules explicitly outside spatial projection", () => {
    for (const id of ["ARCH-001", "ARCH-027", "QUERY-001", "XSTATE-001", "DEPS-006"]) {
      const metadata = getRuleArchitectureMetadata(id);
      expect(metadata.status, id).toBe("unmapped");
      expect(metadata.effects, id).toEqual([]);
      expect(metadata.projection.support, id).toBe("unsupported");
      expect(metadata.projection.reason, id).not.toBe("");
    }
  });
});
