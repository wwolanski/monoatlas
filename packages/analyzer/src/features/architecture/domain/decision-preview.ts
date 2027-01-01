import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { architectureDecisionCatalog, resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import type { ArchitectureInput, ArchitectureFeatureSelections, ReferenceArchitecturePaths } from "#src/features/architecture/domain/model.types.js";
import { normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

interface DecisionPreviewConflict {
  readonly code: string;
  readonly message: string;
  readonly owner?: string;
  readonly decision?: string;
  readonly choices?: readonly string[];
}
interface DecisionConfigurationChange {
  readonly path: string;
  readonly operation: "add" | "replace" | "remove";
  readonly before: unknown;
  readonly after: unknown;
  readonly requested: boolean;
  readonly reason: string;
}
interface DecisionPreviewInput {
  readonly architecture: ArchitectureInput | null;
  readonly paths?: Partial<ReferenceArchitecturePaths>;
  readonly decision: string;
  readonly value: string;
  readonly featureName?: string;
  readonly featureNames?: readonly string[];
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly expectedFingerprint?: string;
}
interface ArchitectureDecisionCandidate {
  readonly status: "ready" | "unresolved";
  readonly candidate: ArchitectureInput | null;
  readonly changes: readonly DecisionConfigurationChange[];
  readonly conflicts: readonly DecisionPreviewConflict[];
}
interface DecisionState {
  owner: string | undefined;
  values: Record<string, string>;
  enabled: Record<string, boolean>;
  required: Set<string>;
}

const equal = (left: unknown, right: unknown) => canonicalJson(left) === canonicalJson(right);

function activateRequiredExtensions(
  id: string, selected: string, state: DecisionState,
  store: (id: string, selected: string | boolean, owner: string | undefined, field: "decisions" | "extensions", reason: string) => void,
) {
  const definition = architectureDecisionCatalog.decisions[id];
  const pending = [...extensionRequirements(definition), ...extensionRequirements(definition.options[selected])];
  let changed = false;
  while (pending.length) {
    const extension = pending.shift()!;
    if (state.enabled[extension]) continue;
    store(extension, true, state.owner, "extensions", `${id}=${selected} requires extension ${extension}.`);
    pending.push(...extensionRequirements(architectureDecisionCatalog.extensions[extension]));
    changed = true;
  }
  return changed;
}

function satisfyDecisionRequirements(
  state: DecisionState, id: string, root: ArchitectureInput,
  store: (id: string, selected: string | boolean, owner: string | undefined, field: "decisions" | "extensions", reason: string) => void,
  fail: (code: string, message: string, extra?: Partial<DecisionPreviewConflict>) => void,
): boolean {
  const selected = state.values[id];
  let changed = activateRequiredExtensions(id, selected, state, store);
  const requirements = architectureDecisionCatalog.decisions[id].options[selected].requiresDecisions ?? {};
  for (const [required, allowed] of Object.entries(requirements)) {
    if (!allowed.includes(state.values[required])) {
      const fallback = root.decisions?.[required];
      const replacement = fallback && allowed.includes(fallback) ? fallback : allowed.length === 1 ? allowed[0] : null;
      if (!replacement || state.required.has(required)) {
        fail("decision-conflict", `${id}=${selected} requires a compatible ${required} choice.`, { owner: state.owner ?? "feature-template", decision: required, choices: allowed });
        continue;
      }
      store(required, replacement, state.owner, "decisions", `${id}=${selected} requires ${required}=${replacement}.`);
      changed = true;
    }
    if (!state.required.has(required)) { state.required.add(required); changed = true; }
  }
  return changed;
}

/** Identify the exact data used by a preview; it is never an authorization to write. */
export function decisionPreviewFingerprint(input: unknown): string {
  return seedDataFingerprint({ catalog: architectureDecisionCatalog, input });
}

export function compareConfigurationChanges(
  before: unknown, after: unknown, requestedPath?: string, reasons = new Map<string, string>(),
  segments = ["architecture"],
): DecisionConfigurationChange[] {
  if (equal(before, after)) return [];
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  if ((record(before) || before === undefined) && (record(after) || after === undefined) &&
      new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]).size) {
    return [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort().flatMap((key) =>
      compareConfigurationChanges(before?.[key], after?.[key], requestedPath, reasons, [...segments, key]));
  }
  const path = segments.join(".");
  return [{ path, operation: after === undefined ? "remove" : before === undefined ? "add" : "replace",
    before: before ?? null, after: after ?? null, requested: path === requestedPath,
    reason: path === requestedPath ? "Requested decision choice." : reasons.get(path) ?? "Required to keep the effective architecture contract valid." }];
}

/** Reconcile data only. Multiple alternatives without a catalog default remain a conflict. */
export function reconcileArchitectureDecision(
  { architecture, decision, value, featureName, featureNames = [] }: DecisionPreviewInput,
): ArchitectureDecisionCandidate {
  if (featureName !== undefined) assertFeatureName(featureName, "Choose a valid feature owner.");
  for (const owner of featureNames) assertFeatureName(owner, "Choose valid feature owners.");
  const definition = architectureDecisionCatalog.decisions[decision];
  const conflicts: DecisionPreviewConflict[] = [];
  const fail = (code: string, message: string, extra: Partial<DecisionPreviewConflict> = {}) => conflicts.push({ code, message, ...extra });
  if (!definition) fail("unknown-decision", `Unknown architecture decision ${decision}.`);
  else if (!Object.hasOwn(definition.options, value)) fail("unknown-value", `Unknown option ${decision}=${value}.`, { choices: Object.keys(definition.options) });
  else if (definition.scope === "feature" && !featureName) fail("feature-required", "Choose a feature path for this feature-scoped decision.");
  if (conflicts.length) return { status: "unresolved", candidate: null, changes: [], conflicts };
  let normalized;
  try { normalized = normalizeArchitecture(architecture); }
  catch (error) { return { status: "unresolved", candidate: null, changes: [], conflicts: [{ code: "invalid-architecture", message: error instanceof Error ? error.message : String(error) }] }; }
  if (!normalized) return { status: "unresolved", candidate: null, changes: [], conflicts: [{ code: "no-profile", message: "Configure an architecture before proposing a decision." }] };
  const candidate: { features?: Record<string, ArchitectureFeatureSelections> } & ArchitectureInput = structuredClone(architecture!);
  const localName = definition.scope === "feature" ? featureName : undefined;
  const pathFor = (id: string, owner: string | undefined, field = "decisions") => ["architecture", ...(architectureDecisionCatalog[field === "decisions" ? "decisions" : "extensions"][id].scope === "feature" && owner ? ["features", owner] : []), field, id].join(".");
  const requestedPath = pathFor(decision, localName);
  const reasons = new Map<string, string>();
  const contexts = [undefined, ...new Set([...Object.keys(normalized.features), ...featureNames, ...(featureName ? [featureName] : [])])];
  const states = contexts.map((owner) => {
    const resolved = resolveArchitectureSelections(normalized, owner);
    return { owner, values: Object.fromEntries(resolved.decisionRecord.map(({ id, value }) => [id, value])),
      enabled: Object.fromEntries(resolved.extensionRecord.map(({ id, enabled }) => [id, enabled])), required: new Set<string>() };
  });
  type State = typeof states[number];
  const store = (id: string, selected: string | boolean, owner: string | undefined, field: "decisions" | "extensions", reason: string) => {
    const scope = architectureDecisionCatalog[field === "decisions" ? "decisions" : "extensions"][id].scope;
    if (scope === "feature" && owner) candidate.features ??= {};
    const target = scope === "feature" && owner ? (candidate.features![owner] ??= {}) : candidate;
    Object.assign(target, { [field]: { ...target[field], [id]: selected } });
    reasons.set(pathFor(id, owner, field), reason);
    for (const state of states) {
      if (scope === "repository" || state.owner === owner) (field === "decisions" ? state.values : state.enabled)[id] = selected;
    }
  };
  store(decision, value, localName, "decisions", "Requested decision choice.");
  const root = architectureDecisionCatalog.blueprints[normalized.blueprint];
  const active = (state: State, id: string, option: string) => option !== null && [...extensionRequirements(architectureDecisionCatalog.decisions[id]), ...extensionRequirements(architectureDecisionCatalog.decisions[id].options[option])].every((id) => state.enabled[id]);
  const compatible = (state: State, id: string, option: string) => active(state, id, option) && Object.entries(architectureDecisionCatalog.decisions[id].options[option].requiresDecisions ?? {})
    .every(([required, allowed]) => active(state, required, state.values[required]) && allowed.includes(state.values[required]));
  const select = (options: readonly string[], fallback: string) => options.includes(fallback) ? fallback : options.length === 1 ? options[0] : null;
  const relevant = definition.scope === "repository" ? states : states.filter(({ owner }) => owner === featureName);
  for (const state of relevant) state.required.add(decision);
  for (let pass = 0; pass < Object.keys(architectureDecisionCatalog.decisions).length * 2; pass += 1) {
    let changed = false;
    for (const state of states) {
      for (const [id, selected] of Object.entries(state.values)) {
        if (selected !== null || !extensionRequirements(architectureDecisionCatalog.decisions[id]).every((extension) => state.enabled[extension])) continue;
        const available = Object.keys(architectureDecisionCatalog.decisions[id].options).filter((option) => active(state, id, option));
        const replacement = select(available, root.decisions[id]);
        if (!replacement) fail("decision-conflict", `Select a value for the activated ${id} decision.`, { owner: state.owner ?? "feature-template", decision: id, choices: available });
        else { store(id, replacement, state.owner, "decisions", `The activated capability requires a value for ${id}.`); changed = true; }
      }
      for (const id of state.required) {
        changed = satisfyDecisionRequirements(state, id, root, store, fail) || changed;
      }
      for (const [id, selected] of Object.entries(state.values)) {
        if (!active(state, id, selected) || compatible(state, id, selected) || state.required.has(id)) continue;
        const alternatives = Object.keys(architectureDecisionCatalog.decisions[id].options).filter((option) => compatible(state, id, option));
        const replacement = select(alternatives, root.decisions[id]);
        if (!replacement) fail("decision-conflict", `Select a compatible ${id} option.`, { owner: state.owner ?? "feature-template", decision: id, choices: alternatives });
        else { store(id, replacement, state.owner, "decisions", `${decision}=${value} requires updating the dependent ${id} choice.`); changed = true; }
      }
    }
    if (conflicts.length) break;
    if (!changed) break;
    if (pass === Object.keys(architectureDecisionCatalog.decisions).length * 2 - 1) fail("decision-conflict", "Decision dependencies did not converge.");
  }
  if (!conflicts.length) {
    try { normalizeArchitecture(candidate); }
    catch (error) { fail("invalid-composition", error instanceof Error ? error.message : String(error)); }
  }
  return { status: conflicts.length ? "unresolved" : "ready", candidate: conflicts.length ? null : candidate,
    changes: compareConfigurationChanges(architecture, candidate, requestedPath, reasons), conflicts };
}
