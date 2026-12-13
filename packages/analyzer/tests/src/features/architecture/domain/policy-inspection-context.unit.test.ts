import { describe, expect, it } from "vitest";

import {
  createReferenceArchitecture, resolveArchitecturePolicyModel,
  getArchitecturePolicyInspection, explainArchitectureControl,
} from "@monoatlas/analyzer/architecture";

function model(architecture = {}) {
  return resolveArchitecturePolicyModel({ references: [createReferenceArchitecture({ featureName: "orders", architecture })] });
}

function inspection(value: ReturnType<typeof model>, path: string, kind: "file" | "directory" = "file") {
  return getArchitecturePolicyInspection(value, { path, kind });
}

const effect = (value: ReturnType<typeof inspection> | ReturnType<typeof explainArchitectureControl>, id = "ui-local-state") => value.effects.find(({ effect }) => effect.definitionId === id)!;
const input = (context: ReturnType<typeof effect>["context"], parameter: string) => context.inputs.find((entry) => entry.parameter === parameter);

describe("policy inspection contextual inputs", () => {
  it.each(["configuration", "feature"])("exposes the known runtime and its %s origin in pure control explanations", (source) => {
    const architecture = { extensions: { "ui-state": true }, decisions: { "ui-state-engine": "zustand" } };
    if (source === "feature") {
      architecture.decisions["ui-state-engine"] = "react";
      Object.assign(architecture, { features: { orders: { decisions: { "ui-state-engine": "zustand" } } } });
    }
    const value = model(architecture);
    const boundary = value.boundaries.find(({ owner, statePolicy }) => owner === "orders" && statePolicy?.responsibility === "runtime");
    const path = `${boundary!.path}/Provider.tsx`;
    const explanation = explainArchitectureControl(value, { path, kind: "file", ruleId: "STATE-013" });
    const local = effect(explanation, "ui-zustand-runtime-state");
    expect(local.context.boundary).toMatchObject({ path: boundary!.path, owner: "orders", stateRole: "runtime",
      statePolicy: { engine: "zustand", module: "ui-state", responsibility: "runtime" } });
    expect(local.context.boundary!.provenance).toContainEqual(expect.objectContaining({
      kind: "decision", id: "ui-state-engine", value: "zustand", owner: "orders", source,
    }));
    expect(input(local.context, "state")).toMatchObject({ status: "resolved", value: {
      engine: "zustand", module: "ui-state", responsibility: "runtime",
    }, origins: [expect.objectContaining({ id: "ui-state-engine", value: "zustand", owner: "orders", source })] });
    expect(input(local.context, "owner")).toMatchObject({ status: "resolved", value: "orders", origins: [] });
    expect(local.effect.origins).toContainEqual(expect.objectContaining({ decision: expect.objectContaining({ id: "ui-state-engine", value: "zustand", source }) }));
    expect(local.effect.unresolvedInputs.find(({ parameter }) => parameter === "state")!.status).toBe("context-required");
    expect(local.evaluation).toMatchObject({ permission: "conditional", conditions: expect.arrayContaining([
      expect.objectContaining({ id: "zustand-runtime-retention" }),
    ]) });
    expect(local.execution).toBeNull();
    expect(JSON.parse(JSON.stringify(explanation))).toEqual(explanation);
  });

  it("resolves a known role and the absence of a local state contract without inventing AST facts", () => {
    const result = inspection(model(), "src/features/orders/ui/components/View.tsx");
    const local = effect(result);
    expect(local.context.boundary).toMatchObject({ path: "src/features/orders/ui/components", uiRole: "components" });
    expect(input(local.context, "uiRole")).toMatchObject({ status: "resolved", value: "components" });
    expect(input(local.context, "state")).toMatchObject({ status: "resolved", value: null, origins: [] });
    expect(local.evaluation.permission).toBe("conditional");
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  });

  it("keeps the imported runtime target unresolved for a declared presentation model", () => {
    const result = inspection(model({ decisions: { "ui-model": "directory" } }), "src/features/orders/ui/model/view-model.ts");
    const purity = effect(result, "ui-model-runtime-boundary");
    expect(purity.context.boundary).toMatchObject({ uiRole: "model" });
    expect(input(purity.context, "uiRole")).toMatchObject({ status: "resolved", value: "model" });
    expect(input(purity.context, "state")!.status).toBe("context-required");
    expect(input(purity.context, "state")).not.toHaveProperty("value");
    expect(purity.evaluation.permission).toBe("conditional");
  });

  it("does not apply the ordinary-hook permission or context to a nested binding", () => {
    const value = model({ extensions: { "ui-state": true }, decisions: {
      "ui-hooks": "directory", "ui-local-state": "components-and-hooks",
    } });
    const ordinary = effect(inspection(value, "src/features/orders/ui/hooks/use-filter.ts"));
    expect(input(ordinary.context, "uiRole")).toMatchObject({ status: "resolved", value: "hooks" });
    expect(input(ordinary.context, "state")).toMatchObject({ status: "resolved", value: null });
    const binding = inspection(value, "src/features/orders/ui/hooks/ui-state/use-draft.ts");
    expect(effect(binding)).toBeUndefined();
    expect(binding.controls.some(({ ruleId }) => ruleId === "STATE-011")).toBe(false);
  });

  it("resolves a component boundary without inventing facts about files inside it", () => {
    const value = model({ decisions: { "ui-hooks": "directory", "ui-model": "directory", "ui-local-state": "components-and-hooks" } });
    const result = inspection(value, "src/features/orders/ui/components", "directory");
    const local = effect(result);
    expect(local).toMatchObject({ relation: "conditional", evaluation: { permission: "conditional" }, context: {
      boundary: { path: "src/features/orders/ui/components", uiRole: "components" },
    } });
    expect(input(local.context, "uiRole")).toMatchObject({ status: "resolved", value: "components" });
    expect(input(local.context, "state")).toMatchObject({ status: "resolved", value: null, origins: [] });
  });
});
