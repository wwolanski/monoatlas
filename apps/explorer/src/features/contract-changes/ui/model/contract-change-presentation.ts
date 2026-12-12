import { catalog } from "@explorer/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, policyOriginLabel, policyOriginTitle, readableValue } from "@explorer/shared/ui/architecture/model/policy-effect-presentation.js";

import type { PolicyEffectComparisonEntry, PolicyEffectLocation, ResolvedPolicyEffect, SemanticIdentity } from "@monoatlas/analyzer/architecture";

export const CHANGE_LABELS = { added: "Added", removed: "Removed", changed: "Changed", "origins-only": "Source only", unchanged: "Unchanged" };
const ASPECT_LABELS = { scope: "Scope", conditions: "Conditions", origins: "Value sources", parameters: "Values" };

export function contractIdentity(effect: ResolvedPolicyEffect): SemanticIdentity {
  const definition = catalog.policyEffects.definitions.find((item) => item.id === effect.definitionId);
  const binding = definition?.parameters[definition.establishedBy];
  return (binding?.source === "decision" ? catalog.decisions[binding.id]?.identity : undefined) ?? catalog.modules[effect.module].identity;
}

export function changedParameters(change: PolicyEffectComparisonEntry): { key: string; label: string; before: string; after: string; title?: string }[] {
  const keys = [...new Set([...Object.keys(change.before?.parameters ?? {}), ...Object.keys(change.after?.parameters ?? {})])];
  return keys.filter((key) => change.before?.parameters[key] !== change.after?.parameters[key]).map((key) => {
    const origin = (change.after?.origins ?? change.before?.origins)?.find((item) => item.parameter === key);
    const decisionId = origin?.decision?.id;
    const value = (effect: ResolvedPolicyEffect | null): string => effect && Object.hasOwn(effect.parameters, key)
      ? readableValue(key, effect.parameters[key], decisionId) : "Absent";
    return {
      key,
      label: origin?.catalog ? `${policyOriginLabel(origin)} · ${parameterLabel(key)}` : parameterLabel(key, decisionId),
      ...(origin ? { title: policyOriginTitle(origin) } : {}),
      before: value(change.before),
      after: value(change.after),
    };
  });
}

export function changeSummary(change: PolicyEffectComparisonEntry): string {
  const values = changedParameters(change).map((parameter) => `${parameter.before} → ${parameter.after}`);
  if (change.status === "added") return "Contract added";
  if (change.status === "removed") return "Contract removed";
  return values.join(" · ") || change.changed.map((aspect) => ASPECT_LABELS[aspect]).join(" · ");
}

export function changedLocations(change: PolicyEffectComparisonEntry): { path: string; before?: PolicyEffectLocation; after?: PolicyEffectLocation }[] {
  const before = new Map(change.before?.locations.map((location) => [location.path, location]));
  const after = new Map(change.after?.locations.map((location) => [location.path, location]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap((path) => {
    const previous = before.get(path);
    const current = after.get(path);
    const active = [previous, current].some((location) => location && (location.permission !== "out-of-scope" || location.presence !== "out-of-scope"));
    if (!active) return [];
    const assessment = (location: typeof previous) => location && [location.permission, location.presence, location.reason, location.conditions];
    return JSON.stringify(assessment(previous)) === JSON.stringify(assessment(current)) ? [] : [{ path, before: previous, after: current }];
  });
}
