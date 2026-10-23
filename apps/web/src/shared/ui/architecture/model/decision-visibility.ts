import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";

interface DecisionSelections {
  readonly decisions: readonly { readonly id: string; readonly current: { readonly value: string } }[];
}

/** Hide subscription choices unless their owning state module uses Zustand. */
export function isArchitectureDecisionRelevant(decisionId: string, options: DecisionSelections): boolean {
  const decision = catalog.decisions[decisionId];
  const state = decision && catalog.modules[decision.module]?.state;
  if (!state?.subscriptionDecision || state.subscriptionDecision !== decisionId) return true;
  return options.decisions.find((entry) => entry.id === state.engineDecision)?.current.value === "zustand";
}
