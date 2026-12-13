import { useCallback, useState } from "react";

import type { ArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";

interface PolicySelection { effectId: string; owner: string; }
interface ConfigurationTarget { decisionId: string; owner: string; revision: number; returnTo?: HTMLElement; }
interface PolicyNavigation {
  policySelection: PolicySelection | null;
  onPolicySelectionChange: (selection: PolicySelection | null) => void;
  configurationTarget: ConfigurationTarget | null;
  onConfigureDecision: (decisionId: string, owner: string) => void;
  policyProjectionNotice: string | null;
  onDismissPolicyProjectionNotice: () => void;
}

interface ProjectionState { selection: PolicySelection | null; notice: string | null; }

export function usePolicyNavigation(selectFeature: (name: string) => void, model: ArchitecturePolicyModel, activeFeatureName: string, contextId = ""): PolicyNavigation {
  const [projection, setProjection] = useState<ProjectionState>({ selection: null, notice: null });
  const [configurationTarget, setConfigurationTarget] = useState<ConfigurationTarget | null>(null);
  const [previousContext, setPreviousContext] = useState(contextId);
  if (previousContext !== contextId) {
    setPreviousContext(contextId);
    setProjection({ selection: null, notice: null });
    setConfigurationTarget(null);
  }
  const selection = projection.selection;
  const ownerChanged = selection !== null && selection.owner !== "repository" && selection.owner !== activeFeatureName;
  const subjectRemoved = selection !== null && !model.effects.some((effect) => effect.owner === selection.owner && (effect.instanceId === selection.effectId || effect.definitionId === selection.effectId));
  const current = ownerChanged || subjectRemoved ? { selection: null, notice: ownerChanged ? "Policy projection closed: the active feature changed." : "Policy projection closed: its subject is no longer available." } : projection;
  if (current !== projection) setProjection(current);
  return {
    policySelection: current.selection,
    onPolicySelectionChange: useCallback((value: PolicySelection | null) => setProjection({ selection: value, notice: null }), [setProjection]),
    policyProjectionNotice: current.notice,
    onDismissPolicyProjectionNotice: () => setProjection((previous) => ({ ...previous, notice: null })),
    configurationTarget,
    onConfigureDecision: (decisionId, owner) => {
      if (owner !== "repository" && owner !== activeFeatureName) selectFeature(owner);
      const source = document.activeElement;
      const returnTo = source instanceof HTMLElement && source !== document.body && !source.closest('[role="dialog"]') ? source : undefined;
      setConfigurationTarget((previous) => ({ decisionId, owner, returnTo, revision: (previous?.revision ?? 0) + 1 }));
    },
  };
}
