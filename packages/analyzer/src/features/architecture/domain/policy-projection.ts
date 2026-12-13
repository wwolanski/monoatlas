import type {
  ArchitecturePolicyModel, ArchitecturePolicyProjection, ArchitecturePolicyInspection,
  ArchitectureControlExplanation, ControlCoverage, PolicyEffectEvaluation, PolicyModelBoundary,
  ResolvedPolicyEffect,
} from "#src/features/architecture/domain/model.types.js";
import { resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
import { evaluatePolicyEffect, getPolicyEffectContext } from "#src/features/architecture/domain/policy-contract.js";
import { combinePolicyEffectConstraints } from "#src/features/architecture/domain/policy-effect-overlap.js";
import { assertPolicyModel, policyPathIsValid } from "#src/features/architecture/domain/policy-model.js";
import { isStylePolicyEffect } from "#src/features/architecture/domain/style-policy-projection.js";

type Kind = "file" | "directory" | "unknown";
type Entry = ArchitecturePolicyProjection["nodes"][number]["effects"][number];
interface Summary {
  effect: ResolvedPolicyEffect;
  values: Map<string, PolicyEffectEvaluation>;
  direct: PolicyEffectEvaluation | null;
}
interface InspectionOptions { path?: string; kind?: Kind; coverage?: ControlCoverage | null }

const within = (path: string, parent: string) => parent === "." || path === parent || path.startsWith(`${parent}/`);
const relevant = (value: PolicyEffectEvaluation) => value.permission !== "out-of-scope" || (value.presence ?? "out-of-scope") !== "out-of-scope";
const unique = <T>(values: readonly T[]) => [...new Map(values.map((value) => [JSON.stringify(value), value])).values()];

function aggregate(values: readonly PolicyEffectEvaluation[]): PolicyEffectEvaluation {
  const permissions = new Set(values.map((value) => value.permission));
  const presences = new Set(values.map((value) => value.presence ?? "out-of-scope"));
  return {
    permission: permissions.size > 1 ? "mixed" : values[0]?.permission ?? "unknown",
    presence: presences.size > 1 ? "mixed" : values[0]?.presence ?? "out-of-scope",
    conditions: unique(values.flatMap((value) => value.conditions)).sort((a, b) => a.id.localeCompare(b.id) || a.description.localeCompare(b.description)),
    reason: values.length > 1 && (permissions.size > 1 || presences.size > 1)
      ? "This parent contains narrower responsibilities with different constraints. Inspect the child effects and conditions."
      : values.map(({ reason }) => reason).sort()[0] ?? "No responsibility context is available for this place.",
  };
}

function boundaryFor(model: ArchitecturePolicyModel, path: string, kind: Kind) {
  return resolveArchitecturePath({ profile: "feature-layered", version: 2, nodes: model.boundaries }, path, kind);
}

function evaluationAt(
  model: ArchitecturePolicyModel, effect: ResolvedPolicyEffect, path: string, kind: Kind,
  context?: { match: ReturnType<typeof boundaryFor>; byOwner: Map<string, PolicyModelBoundary[]> },
): Pick<Entry, "evaluation" | "relation" | "recognized"> {
  const match = context?.match ?? boundaryFor(model, path, kind);
  const reference = { nodes: context?.byOwner.get(effect.owner) ?? model.boundaries.filter((node) => node.owner === effect.owner) };
  const insideOwner = reference.nodes.some((node) => node.nodeId === "feature.ui" && within(path, node.path));
  const local: PolicyEffectEvaluation = match.node ? evaluatePolicyEffect(effect, { reference, node: match.node, path })
    : isStylePolicyEffect(effect) ? evaluatePolicyEffect(effect, { reference, node: null, path })
      : insideOwner ? { permission: "unknown", presence: "unknown", conditions: [], reason: "The owning UI scope is known, but no declared responsibility recognizes this place." }
        : { permission: "out-of-scope", presence: "out-of-scope", conditions: [], reason: "This place is outside the effect's owning UI scope." };
  const descendants = kind === "file" || match.node?.kind === "file" ? []
    : effect.locations.filter((location) => location.path !== path && within(location.path, path));
  const values = match.node ? [local, ...descendants] : descendants;
  const evaluation = values.length ? aggregate(values) : local;
  const hasLocal = match.node && relevant(local);
  const relation = !hasLocal && descendants.some(relevant) ? "descendant-summary"
    : evaluation.permission === "mixed" || evaluation.presence === "mixed" ? "descendant-summary"
      : match.kind === "within-boundary" ? "inherited" : evaluation.permission === "conditional" ? "conditional" : "local";
  return { evaluation, relation, recognized: Boolean(match.node) || descendants.length > 0 };
}

function subjectSummary(effects: readonly Entry[]) {
  const groups = new Map<string, Entry[]>();
  for (const entry of effects) {
    if (!groups.has(entry.subject)) groups.set(entry.subject, []);
    groups.get(entry.subject)!.push(entry);
  }
  return [...groups].map(([subject, entries]) => ({
    subject,
    permission: combinePolicyEffectConstraints(entries.map((entry) => ({
      instanceId: entry.instanceId, combination: "all-constraints", permission: entry.evaluation.permission,
    }))).permission,
    presence: aggregate(entries.map(({ evaluation }) => evaluation)).presence,
  }));
}

function projectionEntries(model: ArchitecturePolicyModel, selected: readonly ResolvedPolicyEffect[]) {
  const summaries = new Map<string, Map<string, Summary>>();
  const byOwner = new Map<string, ResolvedPolicyEffect[]>();
  const boundaries = new Map(model.boundaries.map((node) => [node.path, node]));
  // Fold the complete boundary contract before consulting visible seed rows.
  // Repeated values are compressed; each effect visits only its own boundaries.
  for (const effect of selected) {
    if (!byOwner.has(effect.owner)) byOwner.set(effect.owner, []);
    byOwner.get(effect.owner)!.push(effect);
    for (const location of effect.locations) {
      const parts = location.path.split("/");
      const { permission, presence, conditions, reason } = location;
      const value = { permission, presence, conditions, reason };
      const key = JSON.stringify(value);
      for (const path of [".", ...parts.map((_, index) => parts.slice(0, index + 1).join("/"))]) {
        if (!summaries.has(path)) summaries.set(path, new Map());
        const entries = summaries.get(path)!;
        if (!entries.has(effect.instanceId)) entries.set(effect.instanceId, { effect, values: new Map(), direct: null });
        const summary = entries.get(effect.instanceId)!;
        summary.values.set(key, value);
        if (path === location.path) summary.direct = value;
      }
    }
  }
  return model.nodes.map((node) => {
    const summary = summaries.get(node.path);
    let effects: Entry[];
    if (summary) effects = [...summary.values()].map<Entry>(({ effect, values, direct }) => {
      const evaluation = aggregate([...values.values()]);
      return { instanceId: effect.instanceId, definitionId: effect.definitionId, subject: effect.subject,
        evaluation, recognized: true,
        relation: !direct || !relevant(direct) || evaluation.permission === "mixed" || evaluation.presence === "mixed"
          ? "descendant-summary" : evaluation.permission === "conditional" ? "conditional" : "local" };
    }).filter((entry) => relevant(entry.evaluation));
    else {
      const parts = node.path.split("/");
      let owner;
      for (let length = parts.length; length > 0; length -= 1) {
        const boundary = boundaries.get(parts.slice(0, length).join("/"));
        if (boundary) { owner = boundary.owner; break; }
      }
      effects = ((owner === undefined ? undefined : byOwner.get(owner)) ?? []).map((effect) => ({
        instanceId: effect.instanceId, definitionId: effect.definitionId, subject: effect.subject,
        ...evaluationAt(model, effect, node.path, node.kind),
      })).filter((entry) => relevant(entry.evaluation));
    }
    return { ...node, effects, subjects: subjectSummary(effects) };
  });
}

/** Select a single effect or policy. Permissions for different subjects stay distinct. */
export function getArchitecturePolicyProjection(
  model: ArchitecturePolicyModel, { effectId, policyId, owner }: ArchitecturePolicyProjection["subject"] = {},
): ArchitecturePolicyProjection {
  assertPolicyModel(model);
  if (Boolean(effectId) === Boolean(policyId)) throw new TypeError("Select one effectId or policyId for a policy projection.");
  const selected = model.effects.filter((effect) => (!owner || effect.owner === owner) &&
    (effectId ? effect.definitionId === effectId || effect.instanceId === effectId : effect.policy === policyId))
    .sort((a, b) => a.instanceId.localeCompare(b.instanceId));
  const nodes = projectionEntries(model, selected);
  const visible = new Set(model.nodes.map(({ path }) => path));
  return {
    apiVersion: "monoatlas.policy-projection/v1",
    status: model.status === "no-profile" ? "no-profile" : selected.some((effect) => effect.projection.support === "spatial") ? "ready" : "unsupported",
    subject: { ...(effectId ? { effectId } : { policyId }), ...(owner ? { owner } : {}) },
    effects: selected, nodes,
    hiddenTargets: selected.flatMap((effect) => effect.locations.filter((location) => relevant(location) && !visible.has(location.path))
      .map((location) => ({ instanceId: effect.instanceId, path: location.path }))),
    limitations: [
      "Projection describes architectural intent. Recognition conditions, checker configuration and execution are independent.",
      "Full reference boundaries determine constraints, including hidden model files and state bindings; displayed rows do not change the contract.",
      "Permissions describe each subject separately. Independent constraints for the same subject are conjoined; parent summaries can be mixed.",
    ],
  };
}

/** Explain effective controls at one place, preserving rule-level coverage as rule-level evidence. */
export function getArchitecturePolicyInspection(
  model: ArchitecturePolicyModel, { path, kind = "unknown", coverage = null }: InspectionOptions = {},
): ArchitecturePolicyInspection {
  assertPolicyModel(model);
  if (!policyPathIsValid(path) || !["file", "directory", "unknown"].includes(kind)) {
    throw new TypeError("Policy inspection requires a normalized path and a valid node kind.");
  }
  const byOwner = new Map<string, PolicyModelBoundary[]>();
  for (const node of model.boundaries) {
    if (!byOwner.has(node.owner)) byOwner.set(node.owner, []);
    byOwner.get(node.owner)!.push(node);
  }
  const match = boundaryFor(model, path, kind);
  const effects = model.effects.map((effect) => {
    const { evaluation, relation } = evaluationAt(model, effect, path, kind, { match, byOwner });
    const context = getPolicyEffectContext(effect, relation === "descendant-summary" ? null : match.node);
    return { effect, evaluation, relation, context, coverage: effect.checks.map(({ rule }) =>
      coverage?.rules.find(({ ruleId }) => ruleId === rule) ?? null), execution: null };
  }).filter(({ evaluation }) => relevant(evaluation));
  const controls = [...new Set(effects.flatMap(({ effect }) => effect.checks.map(({ rule }) => rule)))].sort().map((ruleId) => ({
    ruleId, effects: effects.filter(({ effect }) => effect.checks.some(({ rule }) => rule === ruleId)),
    coverage: coverage?.rules.find((entry) => entry.ruleId === ruleId) ?? null, execution: null,
  }));
  return {
    apiVersion: "monoatlas.policy-inspection/v1", path,
    status: model.status === "no-profile" ? "no-profile" : match.node || effects.length || path === "." ? "available" : "unrecognized",
    effects, controls,
  };
}

export function explainArchitectureControl(
  model: ArchitecturePolicyModel, { ruleId, ...options }: InspectionOptions & { ruleId?: string } = {},
): ArchitectureControlExplanation {
  if (typeof ruleId !== "string" || !ruleId.trim()) throw new TypeError("A non-empty rule ID is required.");
  const inspection = getArchitecturePolicyInspection(model, options);
  const id = ruleId.trim().toUpperCase();
  const control = inspection.controls.find((entry) => entry.ruleId === id);
  return { apiVersion: "monoatlas.control-explanation/v1", path: inspection.path, ruleId: id,
    status: control ? "available" : inspection.status === "no-profile" ? "no-profile" : "unsupported",
    effects: control?.effects ?? [], coverage: control?.coverage ?? options.coverage?.rules.find((entry) => entry.ruleId === id) ?? null,
    execution: null };
}
