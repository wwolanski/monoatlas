import { describe, expect, it } from "vitest";

import { evaluateUiPolicyEffect, getUiPolicyEffectContext, getUiPolicyEffectProjection, resolveUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";
import { createReferenceArchitecture, resolveArchitecturePath } from "@monoatlas/analyzer/architecture";

function reference(decisions = {}, extensions = {}) {
  return createReferenceArchitecture({ featureName: "orders", architecture: { decisions, extensions } });
}

function evaluate(ref: ReturnType<typeof reference>, id: string, suffix: string, facts = {}) {
  const path = `src/features/orders/ui/${suffix}`;
  const node = resolveArchitecturePath(ref, path, "file").node;
  return evaluateUiPolicyEffect(resolveUiPolicyEffect(ref, id), { reference: ref, node, path, facts });
}

describe("shared UI responsibility evaluation", () => {
  it("keeps the component and hook boundary fixed and limits hook-state prohibition to components only", () => {
    const components = reference({ "ui-local-state": "components", "ui-hooks": "directory" });
    const hooks = reference({ "ui-local-state": "components-and-hooks", "ui-hooks": "directory" });
    const location = "hooks/use-input.ts";
    const facts = { api: "useState", functionKind: "hook" };
    expect(evaluate(components, "ui-local-state", location, facts).permission).toBe("allowed");
    expect(evaluate(hooks, "ui-local-state", location, facts).permission).toBe("allowed");
    expect(evaluate(hooks, "ui-local-state", location)).toMatchObject({ permission: "conditional", conditions: expect.arrayContaining([
      expect.objectContaining({ id: "component-or-hook-function" }),
    ]) });
    expect(evaluate(components, "ui-hook-local-state", location, facts).permission).toBe("forbidden");
    expect(evaluate(hooks, "ui-hook-local-state", location, facts).permission).toBe("out-of-scope");
    expect(evaluate(components, "ui-local-state", "components/panel.tsx", { api: "useReducer", functionKind: "component" }).permission).toBe("allowed");
    expect(evaluate(hooks, "ui-local-state", "components/use-input.ts", facts).permission).toBe("forbidden");
  });

  it("preserves declared model and binding children inside otherwise permitted boundaries", () => {
    const ref = reference({ "ui-hooks": "directory", "ui-model": "colocated", "ui-local-state": "components-and-hooks" }, { "ui-state": true });
    expect(evaluate(ref, "ui-local-state", "components/view-model.ts", { api: "useState", functionKind: "component" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-local-state", "hooks/ui-state/use-state.ts", { api: "useState", functionKind: "hook" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-hook-local-state", "hooks/ui-state/use-state.ts", { api: "useState", functionKind: "hook" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-hook-placement", "hooks/ui-state/use-state.ts", { recognizedHook: true }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-model-runtime-boundary", "components/view-model.ts", { runtimeDependency: true, dependencyKind: "value" }).permission).toBe("forbidden");
    expect(evaluate(ref, "ui-model-runtime-boundary", "components/view-model.ts", { runtimeDependency: true, dependencyKind: "type" }).permission).toBe("allowed");
    expect(evaluate(ref, "ui-model-runtime-boundary", "components/helper.ts", { runtimeDependency: true }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-model-input-purity", "components/view-model.ts", { inputMutation: true }).permission).toBe("forbidden");
    expect(evaluate(ref, "ui-model-input-purity", "components/view-model.ts", { externalEffect: true }).permission).toBe("conditional");
    expect(evaluate(ref, "ui-model-effect-purity", "components/view-model.ts", { externalEffect: true }).permission).toBe("forbidden");
    expect(evaluate(ref, "ui-model-effect-purity", "components/view-model.ts", { inputMutation: true }).permission).toBe("conditional");
    expect(evaluate(ref, "ui-formatter-mapper-boundary", "components/view-model.ts", { formatterMapperDependency: true }).permission).toBe("out-of-scope");
  });

  it("places recognized hooks in the fixed ui/hooks directory", () => {
    const ref = reference({ "ui-hooks": "directory" });
    const facts = { recognizedHook: true };
    expect(evaluate(ref, "ui-hook-placement", "components/use-input.ts", facts).permission).toBe("forbidden");
    expect(evaluate(ref, "ui-hook-placement", "hooks/use-input.ts", facts).permission).toBe("allowed");
    expect(evaluate(ref, "ui-hook-placement", "components/use-input.ts", { recognizedHook: false }).permission).toBe("out-of-scope");
  });

  it("limits runtime requirements to their own engines and keeps Zustand retention separate", () => {
    const react = reference({ "ui-state-engine": "react" }, { "ui-state": true });
    const zustand = reference({ "ui-state-engine": "zustand" }, { "ui-state": true });
    const file = "providers/ui-state/provider.tsx";
    expect(evaluate(react, "ui-local-state", file, { api: "useReducer" }).permission).toBe("out-of-scope");
    expect(evaluate(react, "ui-zustand-runtime-state", file, { api: "useState", functionKind: "component", retainsOwnStore: true }).permission).toBe("out-of-scope");
    expect(evaluate(zustand, "ui-local-state", file).permission).toBe("out-of-scope");
    expect(evaluate(zustand, "ui-zustand-runtime-state", file).permission).toBe("conditional");
    expect(evaluate(zustand, "ui-zustand-runtime-state", file, { api: "useState", functionKind: "component", retainsOwnStore: true }).permission).toBe("allowed");
    expect(evaluate(zustand, "ui-zustand-runtime-state", file, { api: "useState", functionKind: "component", retainsOwnStore: false }).permission).toBe("forbidden");
    expect(evaluate(zustand, "ui-zustand-runtime-state", file, { api: "useReducer", functionKind: "component", retainsOwnStore: true }).permission).toBe("forbidden");
  });

  it("keeps structural presence separate from permission and seed existence", () => {
    const ref = reference({ "ui-model": "colocated" });
    expect(evaluate(ref, "ui-model-structure", "components/view-model.ts")).toMatchObject({ permission: "out-of-scope", presence: "optional" });
    expect(evaluate(ref, "ui-model-runtime-boundary", "components/view-model.ts")).toMatchObject({ permission: "conditional", presence: "out-of-scope" });
    const directory = reference({ "ui-model": "directory", "ui-hooks": "directory" });
    expect(evaluate(directory, "ui-model-structure", "model/arbitrary-helper.ts")).toMatchObject({ permission: "out-of-scope", presence: "out-of-scope" });
    expect(evaluate(directory, "ui-hook-structure", "hooks/use-filter.ts")).toMatchObject({ permission: "out-of-scope", presence: "out-of-scope" });
    const modelNode = directory.nodes.find(({ uiRole, kind }) => uiRole === "model" && kind === "directory");
    expect(evaluateUiPolicyEffect(resolveUiPolicyEffect(directory, "ui-model-structure"), { reference: directory, node: modelNode }))
      .toMatchObject({ presence: "optional" });
  });

  it("reports projection support from the actual evaluator dispatch", () => {
    const ref = reference();
    const node = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components")!;
    for (const id of ["ui-hook-placement", "ui-local-state", "ui-hook-local-state", "ui-zustand-runtime-state", "ui-model-input-purity", "ui-model-effect-purity", "ui-model-runtime-boundary", "ui-formatter-mapper-boundary", "ui-hook-structure", "ui-model-structure"]) {
      expect(getUiPolicyEffectProjection(id)).toMatchObject({ support: "spatial", reason: expect.any(String) });
    }
    expect(getUiPolicyEffectProjection("future-effect")).toMatchObject({ support: "unsupported", reason: expect.any(String) });
    const effect = { ...resolveUiPolicyEffect(ref, "ui-local-state")!, definitionId: "future-effect" };
    expect(evaluateUiPolicyEffect(effect, { reference: ref, node }).permission).toBe("unsupported");
  });

  it("resolves source runtime inputs and preserves their actual boundary provenance", () => {
    const ref = reference({ "ui-state-engine": "zustand" }, { "ui-state": true });
    const node = ref.nodes.find(({ statePolicy }) => statePolicy?.responsibility === "runtime")!;
    const effect = resolveUiPolicyEffect(ref, "ui-zustand-runtime-state")!;
    const context = getUiPolicyEffectContext(effect, node);
    expect(context.boundary).toMatchObject({ path: node.path, provenance: [expect.objectContaining({
      id: "ui-state-engine", value: "zustand", source: "configuration", owner: "orders",
    })] });
    expect(context.inputs.find(({ source }) => source === "state-contract"))
      .toMatchObject({ status: "resolved", value: { engine: "zustand", responsibility: "runtime", module: "ui-state" },
        origins: [expect.objectContaining({ id: "ui-state-engine", value: "zustand", source: "configuration" })] });
    expect(context.inputs.find(({ source }) => source === "role")).toMatchObject({ status: "resolved", value: "orders", origins: [] });
    const placement = getUiPolicyEffectContext(resolveUiPolicyEffect(ref, "ui-hook-placement")!, node);
    expect(placement.inputs.find(({ source }) => source === "state-contract")).toMatchObject({ status: "resolved", origins: [] });
    expect(effect.origins).toContainEqual(expect.objectContaining({ decision: expect.objectContaining({ id: "ui-state-engine", value: "zustand", source: "configuration" }) }));
    Object.assign(context.inputs.find(({ source }) => source === "state-contract")!.value!, { engine: "custom" });
    expect(node.statePolicy!.engine).toBe("zustand");
    expect(context.boundary!.statePolicy!.engine).toBe("zustand");
  });

  it("distinguishes known absence of source state from an unresolved model dependency target", () => {
    const ref = reference({ "ui-model": "directory" });
    const ordinary = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components")!;
    const sourceContext = getUiPolicyEffectContext(resolveUiPolicyEffect(ref, "ui-local-state")!, ordinary);
    expect(sourceContext.inputs.find(({ source }) => source === "state-contract"))
      .toMatchObject({ status: "resolved", value: null, origins: [] });
    expect(sourceContext.inputs.find(({ source }) => source === "role"))
      .toMatchObject({ status: "resolved", value: "components" });
    const model = ref.nodes.find(({ uiRole }) => uiRole === "model")!;
    const targetContext = getUiPolicyEffectContext(resolveUiPolicyEffect(ref, "ui-model-runtime-boundary")!, model);
    expect(targetContext.inputs.find(({ source }) => source === "role"))
      .toMatchObject({ status: "resolved", value: "model" });
    expect(targetContext.inputs.find(({ source }) => source === "state-contract"))
      .toEqual(expect.objectContaining({ status: "context-required" }));
    expect(targetContext.inputs.find(({ source }) => source === "state-contract")).not.toHaveProperty("value");
    expect(targetContext.inputs.find(({ source }) => source === "state-contract")).not.toHaveProperty("origins");
    const unknown = getUiPolicyEffectContext(resolveUiPolicyEffect(ref, "ui-local-state")!, null);
    expect(unknown.boundary).toBeNull();
    expect(unknown.inputs.every((input) => input.status === "context-required" && !Object.hasOwn(input, "value"))).toBe(true);
  });

  it("does not invent permission with absent contracts, places or another owner", () => {
    const ref = reference();
    const effect = resolveUiPolicyEffect(ref, "ui-local-state")!;
    const node = ref.nodes.find(({ owner, uiRole }) => owner === "orders" && uiRole === "components")!;
    expect(evaluateUiPolicyEffect(null, { reference: ref, node }).permission).toBe("unknown");
    expect(evaluateUiPolicyEffect(effect, { reference: ref }).permission).toBe("unknown");
    expect(evaluateUiPolicyEffect(effect, { reference: ref, node: { ...node, owner: "billing" } }).permission).toBe("out-of-scope");
    expect(evaluateUiPolicyEffect(effect, { reference: ref, node, path: "src/shared/ui/panel.tsx" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-local-state", "components/panel.tsx", { api: "useMemo" }).permission).toBe("out-of-scope");
    expect(evaluateUiPolicyEffect({ ...effect, applicability: "unknown" }, { reference: ref, node }).permission).toBe("unknown");
    expect(evaluateUiPolicyEffect({ ...effect, applicability: "unknown" }, { reference: ref, node: { ...node, owner: "billing" } }).permission).toBe("out-of-scope");
    expect(evaluateUiPolicyEffect({ ...effect, applicability: "unknown" }, { reference: ref, node,
      path: "src/features/orders/domain/entity.ts" }).permission).toBe("out-of-scope");
    expect(evaluateUiPolicyEffect({ ...effect, applicability: "out-of-scope" }, { reference: ref, node }).permission).toBe("out-of-scope");
  });
});
