import { comparePolicyEffects, resolveArchitecturePolicyModel } from "@repoatlas/analyzer/architecture";
import { useMemo, useState } from "react";

import type { ArchitecturePolicyModel, PolicyEffectComparison, SeedProject } from "@repoatlas/analyzer/architecture";

interface ComparisonState { current: ArchitecturePolicyModel; comparison: PolicyEffectComparison | null; }

export function usePolicyComparison(project: SeedProject): ComparisonState {
  const current = useMemo(() => resolveArchitecturePolicyModel({ references: project.references }), [project.references]);
  const [state, setState] = useState<ComparisonState>({ current, comparison: null });
  if (state.current !== current) {
    const updated = { current, comparison: comparePolicyEffects(state.current, current) };
    setState(updated);
    return updated;
  }
  return state;
}
