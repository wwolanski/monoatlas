import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";

import type { PolicyEffectInstance } from "@monoatlas/analyzer/architecture";

type PolicyEffectOrigin = PolicyEffectInstance["origins"][number];

export function policyOriginLabel(origin: PolicyEffectOrigin): string {
  if (origin.decision) return catalog.decisions[origin.decision.id]?.label ?? origin.decision.id;
  const module = catalog.modules[origin.catalog?.module ?? ""]?.label ?? origin.catalog?.module ?? "Architecture catalog";
  return `${module} contract`;
}

export function policyOriginTitle(origin: PolicyEffectOrigin): string {
  if (origin.decision) {
    const decision = origin.decision;
    const module = catalog.modules[decision.module]?.label ?? decision.module;
    return `Decision: ${policyOriginLabel(origin)} · module: ${module} · scope: ${decision.scope} · owner: ${decision.owner} · source: ${decision.source}${decision.preset ? ` · profile: ${decision.preset.preset}@${decision.preset.version}` : ""}`;
  }
  const contract = origin.catalog;
  if (!contract) return "Architecture catalog source";
  const module = catalog.modules[contract.module]?.label ?? contract.module;
  return `Catalog contract: ${contract.id} · module: ${module}`;
}

const PARAMETER_LABELS: Record<string, string> = {
  mode: "Write access", engine: "State engine", binding: "UI state binding", state: "State contract",
  owner: "Owner", placement: "Selector placement", hooks: "Hook placement", module: "Module",
  role: "Architecture role", uiRole: "UI responsibility", stateRole: "State responsibility",
};

export function readableValue(parameter: string, value: string | null, decisionId?: string): string {
  if (value === null) return "Not resolved";
  if (decisionId) {
    const option = catalog.decisions[decisionId]?.options[value];
    if (option) return option.label;
  }
  if (parameter === "engine") return catalog.stateEngines[value]?.label ?? value;
  if (parameter === "owner" || parameter === "module") return catalog.modules[value]?.label ?? value;
  if (parameter === "state") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === "object") return JSON.stringify(parsed, null, 2);
    } catch {
      // Most state contracts are short identifiers, which are clearer as written.
    }
  }
  return value;
}

export function parameterLabel(parameter: string, decisionId?: string): string {
  return (decisionId && catalog.decisions[decisionId]?.label) ?? PARAMETER_LABELS[parameter] ??
    parameter.replace(/[-_]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}
