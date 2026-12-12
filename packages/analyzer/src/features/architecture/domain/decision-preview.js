import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { architectureDecisionCatalog as catalog, resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
import { assertFeatureName } from "#src/features/architecture/domain/feature-name.js";
import { normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { extensionRequirements } from "#src/features/architecture/domain/validate-catalog.js";

const equal = (left, right) => canonicalJson(left) === canonicalJson(right);

/** Identify the exact data used by a preview; it is never an authorization to write. */
export function decisionPreviewFingerprint(input) {
  return seedDataFingerprint({ catalog, input });
}

export function compareConfigurationChanges(before, after, requestedPath, reasons = new Map(), segments = ["architecture"]) {
  if (equal(before, after)) return [];
  const record = (value) => value && typeof value === "object" && !Array.isArray(value);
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
export function reconcileArchitectureDecision({ architecture, decision, value, featureName, featureNames = [] }) {
  if (featureName !== undefined) assertFeatureName(featureName, "Choose a valid feature owner.");
  for (const owner of featureNames) assertFeatureName(owner, "Choose valid feature owners.");
  const definition = catalog.decisions[decision];
  const conflicts = [];
  const fail = (code, message, extra = {}) => conflicts.push({ code, message, ...extra });
  if (!definition) fail("unknown-decision", `Unknown architecture decision ${decision}.`);
  else if (!Object.hasOwn(definition.options, value)) fail("unknown-value", `Unknown option ${decision}=${value}.`, { choices: Object.keys(definition.options) });
  else if (definition.scope === "feature" && !featureName) fail("feature-required", "Choose a feature path for this feature-scoped decision.");
  if (conflicts.length) return { status: "unresolved", candidate: null, changes: [], conflicts };
  let normalized;
  try { normalized = normalizeArchitecture(architecture); }
  catch (error) { return { status: "unresolved", candidate: null, changes: [], conflicts: [{ code: "invalid-architecture", message: error.message }] }; }
  if (!normalized) return { status: "unresolved", candidate: null, changes: [], conflicts: [{ code: "no-profile", message: "Configure an architecture before proposing a decision." }] };
  const candidate = structuredClone(architecture);
  const localName = definition.scope === "feature" ? featureName : undefined;
  const pathFor = (id, owner, field = "decisions") => ["architecture", ...(catalog[field === "decisions" ? "decisions" : "extensions"][id].scope === "feature" && owner ? ["features", owner] : []), field, id].join(".");
  const requestedPath = pathFor(decision, localName);
  const reasons = new Map();
  const contexts = [undefined, ...new Set([...Object.keys(normalized.features), ...featureNames, ...(featureName ? [featureName] : [])])];
  const states = contexts.map((owner) => {
    const resolved = resolveArchitectureSelections(normalized, owner);
    return { owner, values: Object.fromEntries(resolved.decisionRecord.map(({ id, value }) => [id, value])),
      enabled: Object.fromEntries(resolved.extensionRecord.map(({ id, enabled }) => [id, enabled])), required: new Set() };
  });
  const store = (id, selected, owner, field, reason) => {
    const scope = catalog[field === "decisions" ? "decisions" : "extensions"][id].scope;
    if (scope === "feature" && owner) candidate.features ??= {};
    const target = scope === "feature" && owner ? (candidate.features[owner] ??= {}) : candidate;
    target[field] ??= {};
    target[field][id] = selected;
    reasons.set(pathFor(id, owner, field), reason);
    for (const state of states) {
      if (scope === "repository" || state.owner === owner) (field === "decisions" ? state.values : state.enabled)[id] = selected;
    }
  };
  store(decision, value, localName, "decisions", "Requested decision choice.");
  const root = catalog.blueprints[normalized.blueprint];
  const active = (state, id, option) => option !== null && [...extensionRequirements(catalog.decisions[id]), ...extensionRequirements(catalog.decisions[id].options[option])].every((id) => state.enabled[id]);
  const compatible = (state, id, option) => active(state, id, option) && Object.entries(catalog.decisions[id].options[option].requiresDecisions ?? {})
    .every(([required, allowed]) => active(state, required, state.values[required]) && allowed.includes(state.values[required]));
  const select = (options, fallback) => options.includes(fallback) ? fallback : options.length === 1 ? options[0] : null;
  const relevant = definition.scope === "repository" ? states : states.filter(({ owner }) => owner === featureName);
  for (const state of relevant) state.required.add(decision);
  for (let pass = 0; pass < Object.keys(catalog.decisions).length * 2; pass += 1) {
    let changed = false;
    for (const state of states) {
      for (const [id, selected] of Object.entries(state.values)) {
        if (selected !== null || !extensionRequirements(catalog.decisions[id]).every((extension) => state.enabled[extension])) continue;
        const available = Object.keys(catalog.decisions[id].options).filter((option) => active(state, id, option));
        const replacement = select(available, root.decisions[id]);
        if (!replacement) fail("decision-conflict", `Select a value for the activated ${id} decision.`, { owner: state.owner ?? "feature-template", decision: id, choices: available });
        else { store(id, replacement, state.owner, "decisions", `The activated capability requires a value for ${id}.`); changed = true; }
      }
      for (const id of state.required) {
        const selected = state.values[id];
        const requirements = [...extensionRequirements(catalog.decisions[id]), ...extensionRequirements(catalog.decisions[id].options[selected])];
        const pending = [...requirements];
        while (pending.length) {
          const extension = pending.shift();
          if (state.enabled[extension]) continue;
          store(extension, true, state.owner, "extensions", `${id}=${selected} requires extension ${extension}.`);
          pending.push(...extensionRequirements(catalog.extensions[extension]));
          changed = true;
        }
        for (const [required, allowed] of Object.entries(catalog.decisions[id].options[selected].requiresDecisions ?? {})) {
          if (!allowed.includes(state.values[required])) {
            const replacement = select(allowed, root.decisions[required]);
            if (!replacement || state.required.has(required)) {
              fail("decision-conflict", `${id}=${selected} requires a compatible ${required} choice.`, { owner: state.owner ?? "feature-template", decision: required, choices: allowed });
              continue;
            }
            store(required, replacement, state.owner, "decisions", `${id}=${selected} requires ${required}=${replacement}.`);
            changed = true;
          }
          if (!state.required.has(required)) { state.required.add(required); changed = true; }
        }
      }
      for (const [id, selected] of Object.entries(state.values)) {
        if (!active(state, id, selected) || compatible(state, id, selected) || state.required.has(id)) continue;
        const alternatives = Object.keys(catalog.decisions[id].options).filter((option) => compatible(state, id, option));
        const replacement = select(alternatives, root.decisions[id]);
        if (!replacement) fail("decision-conflict", `Select a compatible ${id} option.`, { owner: state.owner ?? "feature-template", decision: id, choices: alternatives });
        else { store(id, replacement, state.owner, "decisions", `${decision}=${value} requires updating the dependent ${id} choice.`); changed = true; }
      }
    }
    if (conflicts.length) break;
    if (!changed) break;
    if (pass === Object.keys(catalog.decisions).length * 2 - 1) fail("decision-conflict", "Decision dependencies did not converge.");
  }
  if (!conflicts.length) {
    try { normalizeArchitecture(candidate); }
    catch (error) { fail("invalid-composition", error.message); }
  }
  return { status: conflicts.length ? "unresolved" : "ready", candidate: conflicts.length ? null : candidate,
    changes: compareConfigurationChanges(architecture, candidate, requestedPath, reasons), conflicts };
}
