import { catalog } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { parameterLabel, readableValue } from "@web/shared/ui/architecture/model/policy-effect-presentation.js";

import type { ArchitectureDecisionPreview, ResolvedPolicyEffect, RuleApplication } from "@repoatlas/analyzer/architecture";

interface PolicyCheckRow {
  rule: string;
  owner: string;
  applications: { before: RuleApplication | null; after: RuleApplication | null }[];
  effects: readonly ResolvedPolicyEffect[];
  state: "active" | "inactive" | "disabled" | "unknown";
}

/** Keep one row per requirement and owner, including references that are inactive. */
export function policyCheckRows(current: readonly RuleApplication[], effects: readonly ResolvedPolicyEffect[], preview: ArchitectureDecisionPreview | null): PolicyCheckRow[] {
  const candidate = preview?.candidateModel?.applications ?? current;
  const linked = new Set(effects.map((effect) => `${effect.owner}:${effect.definitionId}`));
  const explanations = [...new Map([...effects, ...(preview?.candidateModel?.effects ?? [])].map((effect) => [effect.instanceId, effect])).values()];
  const comparison = preview?.applications;
  const changed = new Set(comparison ? [...comparison.enable, ...comparison.disable, ...comparison.change, ...comparison.originsOnly, ...comparison.unresolved].map((entry) => entry.id) : []);
  const previous = new Map(current.map((application) => [application.id, application]));
  const next = new Map(candidate.map((application) => [application.id, application]));
  const rows = new Map<string, PolicyCheckRow>();
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    const before = previous.get(id) ?? null, after = next.get(id) ?? null;
    const application = after ?? before!;
    if (!linked.has(`${application.owner}:${application.target.id}`) && !changed.has(id)) continue;
    const key = `${application.owner}:${application.ruleId}`;
    if (!rows.has(key)) rows.set(key, { rule: application.ruleId, owner: application.owner, applications: [], effects: [], state: "inactive" });
    rows.get(key)!.applications.push({ before, after });
  }
  for (const row of rows.values()) {
    const applications = row.applications.flatMap(({ after }) => after ? [after] : []);
    const targets = new Set(row.applications.flatMap(({ before, after }) => [before?.target.id, after?.target.id]));
    row.effects = explanations.filter((effect) => effect.owner === row.owner && targets.has(effect.definitionId) && effect.checks.some(({ rule }) => rule === row.rule));
    row.state = applications.some((application) => application.applicability === "applicable" && application.controls.enabled) ? "active"
      : applications.some((application) => application.applicability === "applicable") ? "disabled"
        : applications.some((application) => application.applicability === "unknown") ? "unknown" : "inactive";
  }
  return [...rows.values()].sort((a, b) => a.owner.localeCompare(b.owner) || a.rule.localeCompare(b.rule));
}

export function applicationParameterChanges(before: RuleApplication, after: RuleApplication): { label: string; before: string; after: string }[] {
  return [...new Set([...Object.keys(before.parameters), ...Object.keys(after.parameters)])]
    .filter((key) => JSON.stringify(before.parameters[key]) !== JSON.stringify(after.parameters[key]))
    .map((key) => {
      const effect = catalog.policyEffects.definitions.find(({ id }) => id === after.target.id);
      const input = effect?.parameters[key];
      const decisionId = input?.source === "decision" ? input.id : undefined;
      const format = (value: unknown): string => typeof value === "string" || value === null ? readableValue(key, value, decisionId)
        : policyValue(value);
      return { label: parameterLabel(key, decisionId), before: format(before.parameters[key]), after: format(after.parameters[key]) };
    });
}

/** Show containing boundaries first, without repeating every generated file. */
export function boundaryPaths(paths: readonly string[]): string[] {
  return paths.filter((path) => !paths.some((parent) => path !== parent && path.startsWith(`${parent}/`)));
}

export function decisionChangeLabel(path: string): string {
  const id = path.split(".").at(-1)!;
  return catalog.decisions[id]?.label ?? catalog.extensions[id]?.label ?? id;
}

export function decisionChangeValue(path: string, value: unknown): string {
  const id = path.split(".").at(-1)!;
  if (value === null || value === undefined) return "Inherited";
  if (typeof value === "boolean") return value ? "On" : "Off";
  return typeof value === "string" ? readableValue("", value, id) : policyValue(value);
}

export function policyValue(value: unknown): string {
  if (value === null) return "Not resolved";
  if (value === undefined) return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string" || typeof value === "number") return String(value);
  if (Array.isArray(value)) return value.map(policyValue).join(", ");
  if (typeof value === "object") return Object.entries(value).map(([key, item]) => `${parameterLabel(key)}: ${policyValue(item)}`).join(" · ");
  return "Not available";
}
