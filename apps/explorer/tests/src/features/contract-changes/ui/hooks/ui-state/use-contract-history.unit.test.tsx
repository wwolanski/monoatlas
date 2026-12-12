import { compareArchitectureTransitions, createReferenceArchitecture, createSeedDesign, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { describe, expect, it } from "vitest";

import { useContractHistory } from "@explorer/features/contract-changes/ui/hooks/ui-state/use-contract-history.js";

function model(value = "components", owner = "orders", explicit = false) {
  const architecture = explicit
    ? { features: { [owner]: { decisions: { "ui-local-state": value } } } }
    : { decisions: { "ui-local-state": value } };
  return resolveArchitecturePolicyModel({ references: [createReferenceArchitecture({ featureName: owner, architecture })] });
}

function portTransition() {
  const design = (enabled: boolean) => {
    const architecture = { features: { orders: { extensions: { "ports-and-adapters": enabled } } } };
    return { design: createSeedDesign({ featureNames: ["orders"], architecture }), architecture };
  };
  const before = design(false), after = design(true);
  const contract = (value: typeof before) => ({ architecture: value.architecture, applications: value.design.applications,
    paths: value.design.paths, scaffolding: { version: 1, selection: value.design.selection } });
  return compareArchitectureTransitions({ before: contract(before), after: contract(after), featureNames: ["orders"] });
}

describe("contract history", () => {
  it("keeps transitions newest first without duplicating strict renders or recording equivalent projections", () => {
    const initial = model();
    const updated = model("components-and-hooks");
    const { result, rerender } = renderHook(({ current }) => useContractHistory(current, null), {
      initialProps: { current: initial }, wrapper: StrictMode,
    });
    expect(result.current).toEqual([]);
    rerender({ current: updated });
    const first = result.current;
    expect(first).toHaveLength(1);
    expect(first.every((entry) => entry.revision === 1)).toBe(true);
    rerender({ current: model("components-and-hooks") });
    expect(result.current).toEqual(first);
    rerender({ current: initial });
    expect(result.current.slice(-first.length)).toEqual(first);
    expect(result.current[0].revision).toBe(2);
    expect(result.current.filter(({ changes }) => changes.some((change) => change.definitionId === "ui-hook-local-state"))).toHaveLength(2);
  });

  it("keeps provenance-only transitions separate from behavior changes", () => {
    const { result, rerender } = renderHook(({ current }) => useContractHistory(current, null), { initialProps: { current: model() } });
    rerender({ current: model("components", "orders", true) });
    expect(result.current).toHaveLength(1);
    expect(result.current[0].changes.every((change) => change.status === "origins-only" && !change.semanticChange)).toBe(true);
  });

  it("retains removed owners and starts a fresh history when the editor remounts", () => {
    const initial = model();
    const replacement = model("components", "billing");
    const { result, rerender, unmount } = renderHook(({ current }) => useContractHistory(current, null), { initialProps: { current: initial } });
    rerender({ current: replacement });
    expect(result.current).toHaveLength(1);
    expect(result.current[0].changes.some((change) => change.owner === "orders" && change.status === "removed")).toBe(true);
    expect(result.current[0].changes.some((change) => change.owner === "billing" && change.status === "added")).toBe(true);
    unmount();
    const fresh = renderHook(() => useContractHistory(replacement, null));
    expect(fresh.result.current).toEqual([]);
  });

  it("keeps transition guidance attached to its edit after later edits", () => {
    const transitions = portTransition();
    const { result, rerender } = renderHook(({ current, guidance }) => useContractHistory(current, null, guidance), {
      initialProps: { current: model(), guidance: [] as ReturnType<typeof portTransition> },
    });

    rerender({ current: model("components-and-hooks"), guidance: transitions });
    expect(result.current[0].transitions).toEqual(transitions.filter(({ contractTransition }) => contractTransition));
    const firstTransitionEntry = result.current[0];

    rerender({ current: model("components"), guidance: [] });
    expect(result.current).toHaveLength(2);
    expect(result.current[1]).toEqual(firstTransitionEntry);
  });
});
