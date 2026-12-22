import { describe, expect, it } from "vitest";

import { getRuleArchitectureMetadata } from "#src/features/architecture/composition/policy-effects.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import { getUiPresentationDecisionOptions } from "#src/features/architecture/domain/ui-presentation-policy.js";
import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";
import { defineMessage } from "#src/features/rules/domain/registry/define-message.js";
import { inspectRule } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";

const inspection = (id: string) => inspectRule(lintMessageRegistry, id);
const inventoryRuleIds = Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map(({ code }) => code));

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
    const catalog: unknown = architectureDecisionCatalog;
    if (!catalog || typeof catalog !== "object" || !("decisions" in catalog)
        || !catalog.decisions || typeof catalog.decisions !== "object") throw new Error("Missing architecture decisions");
    const decisions = catalog.decisions;
    const decisionIds = new Set([...Object.keys(decisions), ...getUiPresentationDecisionOptions().map(({ id }) => id)]);
    for (const id of inventoryRuleIds) {
      const metadata = inspection(id).configuration.architecture;
      expect(metadata.reason, id).not.toMatch(/No architecture effects are mapped yet/);
      expect(metadata.status, id).toMatch(/^(declared|unmapped)$/);
      expect(Array.isArray(metadata.effects), id).toBe(true);
      expect(metadata.status !== "unmapped" || metadata.effects.length === 0, id).toBe(true);
      const inputs = inspection(id).configuration.inputs;
      expect(inputs.length, id).toBeGreaterThan(id.startsWith("REACT-") ? -1 : 0);
      const referencedDecisions = inputs.map(({ path }) =>
        path.match(/^architecture(?:\.features\.<feature>)?\.decisions\.([^.]+)$/)?.[1]).filter((decision) => decision !== undefined);
      expect(referencedDecisions.every((decision) => decisionIds.has(decision)), id).toBe(true);
      expect(inputs.some(({ path }) => path.includes(".units.")), id).toBe(false);
    }
  });

  it("exposes concrete integration and analysis-scope inputs through inspect-rule", () => {
    const cases = [
      ["BOUNDARY-024", "architecture.features.<feature>.decisions.workflow-engine"],
      ["STATE-001", "architecture.features.<feature>.decisions.state-engine"],
      ["BOUNDARY-031", "architecture.features.<feature>.decisions.state-selectors"],
      ["PURITY-001", "architecture.features.<feature>.decisions.ui-state-selectors"],
      ["PURITY-001", "architecture.features.<feature>.decisions.ui-model"],
      ["PURITY-002", "architecture.features.<feature>.decisions.ui-state-selectors"],
      ["PURITY-002", "architecture.features.<feature>.decisions.ui-model"],
      ["STATE-009", "architecture.features.<feature>.decisions.state-access"],
      ["STATE-009", "architecture.features.<feature>.decisions.ui-state-access"],
      ["PLACEMENT-001", "architecture.features.<feature>.decisions.ui-hooks"],
      ["STATE-012", "architecture.features.<feature>.decisions.ui-local-state"],
      ["BOUNDARY-033", "architecture.features.<feature>.decisions.ui-model"],
      ["QUERY-001", "architecture.features.<feature>.decisions.server-cache-library"],
      ["QUERY-006", "typescript.manifest"],
      ["QUERY-006", "typescript.lintProject"],
      ["QUERY-006", "typescript.projects"],
      ["QUERY-006", "paths.tsconfig"],
      ["ZUSTAND-001", "architecture.features.<feature>.decisions.state-subscriptions"],
      ["ZUSTAND-003", "paths.features"],
      ["ZUSTAND-003", "resolved store target and statePolicy.subscriptions"],
      ["XSTATE-001", "architecture.features.<feature>.decisions.workflow-engine"],
      ["DEPS-008", "architecture.features.<feature>.decisions.server-cache-library"],
      ["IMPORT-001", "paths.source"],
      ["TEST-005", "testing"],
      ["TYPE-001", "typeLocality.ignoredPrefixes"],
      ["TYPE-004", "packages.<id>.architecture.decisions.source-entrypoints"],
      ["TYPE-003", "packages.<id>.architecture.decisions.contract"],
      ["TYPE-004", "applications.<id>.architecture.features.<feature>.extensions.ports-and-adapters"],
      ["TYPE-004", "applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters"],
      ["BOUNDARY-039", "architecture.features.<feature>.extensions.ports-and-adapters"],
      ["BOUNDARY-039", "applications.<id>.architecture.modules.<module>.extensions.ports-and-adapters"],
      ["HTTP-013", "applications.<id>.architecture.extensions.http.decisions.rate-limit"],
      ["SCHEDULE-001", "applications.<id>.architecture.extensions.schedule"],
      ["WORKER-001", "applications.<id>.architecture.extensions.workers"],
      ["SERVER-003", "applications.<id>.architecture.modules.<module>.decisions.storage"],
      ["BOUNDARY-017", "packages.<id>.architecture.extensions.public-imports"],
      ["BOUNDARY-018", "packages.<id>.architecture.decisions.allowed-dependencies"],
      ["VITEST-001", "testingSystem.suites[].runner"],
      ...["TYPESCRIPT-001", "TYPESCRIPT-003", "TYPESCRIPT-004", "TYPESCRIPT-005", "TYPESCRIPT-006", "TYPESCRIPT-007"]
        .flatMap((id) => ["typescript.manifest", "typescript.lintProject", "typescript.projects", "paths.tsconfig"]
          .map((path) => [id, path])),
    ];

    for (const [id, path] of cases) {
      expect(inspection(id).configuration.inputs.map((input) => input.path), id).toContain(path);
    }
  });

  it("limits typed Query parser-project inputs to QUERY-006", () => {
    const typedInputs = ["typescript.manifest", "typescript.lintProject", "typescript.projects", "paths.tsconfig"];
    const queryInputs = (id: string) => inspection(id).configuration.inputs.map(({ path }) => path);
    for (const path of typedInputs) expect(queryInputs("QUERY-006")).toContain(path);
    for (const id of ["QUERY-001", "QUERY-002", "QUERY-003", "QUERY-004", "QUERY-005", "QUERY-007"]) {
      expect(queryInputs(id).filter((path) => typedInputs.includes(path)), id).toEqual([]);
    }
  });

  it("keeps import and integration rules explicitly outside spatial projection", () => {
    for (const id of [
      "BOUNDARY-001", "BOUNDARY-024", "QUERY-001", "XSTATE-001", "DEPS-008",
      "API-022", "API-023", "API-024",
    ]) {
      const metadata = getRuleArchitectureMetadata(id);
      expect(metadata.status, id).toBe("unmapped");
      expect(metadata.effects, id).toEqual([]);
      expect(metadata.projection.support, id).toBe("unsupported");
      expect(metadata.projection.reason, id).not.toBe("");
      expect(inspection(id).configuration.architecture.reason, id).not.toMatch(/No architecture effects are mapped yet/);
    }
  });
});
