import { describe, expect, it } from "vitest";

import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { isArchitectureDecisionRelevant } from "@web/shared/ui/architecture/model/decision-visibility.js";

describe("architecture decision visibility", () => {
  const stateModules = Object.entries(catalog.modules).filter(([, module]) => module.state?.subscriptionDecision);

  it.each(stateModules)('shows "%s" subscription choices only for Zustand', (moduleId, module) => {
    const subscriptionDecision = module.state!.subscriptionDecision!;
    const engineDecision = module.state!.engineDecision;

    for (const engine of ["react", "custom", undefined]) {
      const options = { decisions: engine ? [{ id: engineDecision, current: { value: engine } }] : [] };
      expect(isArchitectureDecisionRelevant(subscriptionDecision, options), `${moduleId} with ${engine ?? "no engine"}`).toBe(false);
    }

    const zustandOptions = { decisions: [{ id: engineDecision, current: { value: "zustand" } }] };
    expect(isArchitectureDecisionRelevant(subscriptionDecision, zustandOptions)).toBe(true);
  });

  it("keeps implementation and access choices visible for every engine", () => {
    for (const [moduleId, module] of stateModules) {
      const state = module.state!;
      for (const id of [state.engineDecision, state.bindingDecision, state.accessDecision].filter(Boolean)) {
        expect(isArchitectureDecisionRelevant(id!, { decisions: [] }), `${moduleId} ${id}`).toBe(true);
      }
    }
  });
});
