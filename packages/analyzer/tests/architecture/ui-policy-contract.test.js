import { describe, expect, it } from "vitest";
import { createReferenceArchitecture, resolveArchitecturePath } from "@repoatlas/analyzer/architecture";
import { evaluateUiPolicyEffect, resolveUiPolicyEffect } from "@/domain/architecture/ui-policy-contract.js";

function reference(decisions = {}, extensions = {}) {
  return createReferenceArchitecture({ featureName: "orders", architecture: { decisions, extensions } });
}

function evaluate(ref, id, suffix, facts = {}) {
  const path = `src/features/orders/ui/${suffix}`;
  const node = resolveArchitecturePath(ref, path, "file").node;
  return evaluateUiPolicyEffect(resolveUiPolicyEffect(ref, id), { reference: ref, node, path, facts });
}

describe("shared UI responsibility evaluation", () => {
  it.each(["colocated", "directory"])("retains function conditions in the %s hook layout", (placement) => {
    const components = reference({ "ui-local-state": "components", "ui-hooks": placement });
    const hooks = reference({ "ui-local-state": "components-and-hooks", "ui-hooks": placement });
    const location = placement === "colocated" ? "components/use-input.ts" : "hooks/use-input.ts";
    const facts = { api: "useState", functionKind: "hook" };
    expect(evaluate(components, "ui-local-state", location, facts).permission).toBe("forbidden");
    expect(evaluate(hooks, "ui-local-state", location, facts).permission).toBe("allowed");
    expect(evaluate(hooks, "ui-local-state", location)).toMatchObject({ permission: "conditional", conditions: expect.arrayContaining([
      expect.objectContaining({ id: "component-or-presentation-hook-function" }),
    ]) });
    expect(evaluate(components, "ui-local-state", "components/panel.tsx", { api: "useReducer", functionKind: "component" }).permission).toBe("allowed");
    expect(evaluate(hooks, "ui-local-state", "components/use-input.ts", facts).permission)
      .toBe(placement === "colocated" ? "allowed" : "forbidden");
  });

  it("preserves declared model and binding children inside otherwise permitted boundaries", () => {
    const ref = reference({ "ui-hooks": "directory", "ui-model": "colocated", "ui-local-state": "components-and-hooks" }, { "ui-state": true });
    expect(evaluate(ref, "ui-local-state", "components/view-model.ts", { api: "useState", functionKind: "component" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-local-state", "hooks/ui-state/use-state.ts", { api: "useState", functionKind: "hook" }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-hook-placement", "hooks/ui-state/use-state.ts", { recognizedHook: true }).permission).toBe("out-of-scope");
    expect(evaluate(ref, "ui-model-purity", "components/view-model.ts", { runtimeDependency: true, dependencyKind: "value" }).permission).toBe("forbidden");
    expect(evaluate(ref, "ui-model-purity", "components/view-model.ts", { runtimeDependency: true, dependencyKind: "type" }).permission).toBe("allowed");
    expect(evaluate(ref, "ui-model-purity", "components/helper.ts", { runtimeDependency: true }).permission).toBe("out-of-scope");
  });

  it.each(["colocated", "directory"])("preserves recognized hook placement in %s mode", (placement) => {
    const ref = reference({ "ui-hooks": placement });
    const facts = { recognizedHook: true };
    expect(evaluate(ref, "ui-hook-placement", "components/use-input.ts", facts).permission).toBe(placement === "colocated" ? "allowed" : "forbidden");
    if (placement === "directory") expect(evaluate(ref, "ui-hook-placement", "hooks/use-input.ts", facts).permission).toBe("allowed");
    expect(evaluate(ref, "ui-hook-placement", "components/use-input.ts", { recognizedHook: false }).permission).toBe("out-of-scope");
  });

  it("keeps the specialized React and Zustand runtime conditions", () => {
    const react = reference({ "ui-state-engine": "react" }, { "ui-state": true });
    const zustand = reference({ "ui-state-engine": "zustand" }, { "ui-state": true });
    const file = "providers/ui-state/provider.tsx";
    expect(evaluate(react, "ui-local-state", file, { api: "useReducer" }).permission).toBe("allowed");
    expect(evaluate(zustand, "ui-local-state", file).permission).toBe("conditional");
    expect(evaluate(zustand, "ui-local-state", file, { api: "useState", functionKind: "component", retainsOwnStore: true }).permission).toBe("allowed");
    expect(evaluate(zustand, "ui-local-state", file, { api: "useState", functionKind: "component", retainsOwnStore: false }).permission).toBe("forbidden");
    expect(evaluate(zustand, "ui-local-state", file, { api: "useReducer", functionKind: "component", retainsOwnStore: true }).permission).toBe("forbidden");
  });

  it("keeps structural presence separate from permission and seed existence", () => {
    const ref = reference({ "ui-model": "colocated" });
    expect(evaluate(ref, "ui-model-structure", "components/view-model.ts")).toMatchObject({ permission: "out-of-scope", presence: "optional" });
    expect(evaluate(ref, "ui-model-purity", "components/view-model.ts")).toMatchObject({ permission: "conditional", presence: "out-of-scope" });
  });

  it("does not invent permission with absent contracts, places or another owner", () => {
    const ref = reference();
    const effect = resolveUiPolicyEffect(ref, "ui-local-state");
    const node = ref.nodes.find(({ uiRole }) => uiRole === "components");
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
