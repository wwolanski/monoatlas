import { architectureDecisionCatalog as catalog, resolveArchitectureSelections } from "#src/domain/architecture/decisions.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/domain/architecture/reference.js";
import { reconcileArchitectureDecision, decisionPreviewFingerprint } from "#src/domain/architecture/decision-preview.js";
import { collectLibraryIntegrationDependencies } from "#src/domain/architecture/library-integrations.js";
import { canonicalJson } from "#src/domain/architecture/canonical-json.js";

function compareRecords(before, after) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys.filter((key) => canonicalJson(before[key]) !== canonicalJson(after[key])).map((key) => ({
    id: key, before: before[key] ?? null, after: after[key] ?? null,
  }));
}

function structureRecords(references) {
  return Object.fromEntries(references.flatMap(({ nodes }) => nodes.map((node) => [JSON.stringify([node.owner, node.nodeId]),
    Object.fromEntries(["path", "owner", "nodeId", "kind", "presence", "requirement", "role", "module"].filter((key) => node[key] !== undefined).map((key) => [key, node[key]]))])));
}

function reviewRecords(references) {
  return Object.fromEntries(references.flatMap((reference) => reference.policyBindings.flatMap((policy) =>
    policy.checks.filter(({ kind }) => kind === "review").map((check) => [JSON.stringify([reference.nodes.find(({ role }) => role === "feature")?.owner ?? "repository", policy.id]), check]))));
}

function referencesFor(architecture, paths, featureName, featureNames) {
  const names = [...new Set([...Object.keys(architecture.features ?? {}), ...featureNames, ...(featureName ? [featureName] : [])])].sort();
  if (names.length) return names.map((featureName) => createReferenceArchitecture({ architecture, paths, featureName }));
  const reference = createReferenceArchitecture({ architecture, paths });
  return [{ ...reference, nodes: reference.nodes.filter(({ owner }) => owner === "repository"),
    decisionRecord: reference.decisionRecord.filter(({ scope }) => scope === "repository"),
    extensionRecord: reference.extensionRecord.filter(({ scope }) => scope === "repository") }];
}

/** Browser-safe proposal. No source is read, checks run or configuration written. */
export function previewArchitectureDecision({ architecture, paths = {}, decision, value, featureName, featureNames = [], rules = {}, expectedFingerprint }, {
  resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects,
}) {
  const input = { architecture, paths, rules, featureNames: [...new Set(featureNames)].sort() };
  const fingerprint = decisionPreviewFingerprint(input);
  const definition = catalog.decisions[decision];
  if (expectedFingerprint !== undefined && expectedFingerprint !== fingerprint) return {
    apiVersion: "repoatlas.decision-preview/v1", status: "unresolved", outcome: "unresolved",
    request: { decision, value, before: null, after: value, scope: definition?.scope ?? null, module: definition?.module ?? null,
      owner: definition?.scope === "repository" ? "repository" : featureName ?? null, fingerprint },
    configurationChanges: [], candidate: null, applications: null, requirements: null, validations: null, counts: null, comparedOwners: [], effects: null, consequences: null,
    conflicts: [{ code: "stale-preview", message: "The preview input changed. Recompute the proposal before using it." }],
    execution: { status: "not-run" }, limitations: [],
  };
  const reconciliation = reconcileArchitectureDecision({ architecture, decision, value, featureName, featureNames });
  const beforeArchitecture = normalizeArchitecture(architecture);
  const current = beforeArchitecture && definition ? resolveArchitectureSelections(beforeArchitecture, featureName).decisionRecord.find(({ id }) => id === decision)?.value : null;
  const request = { decision, value, before: current ?? null, after: value, scope: definition?.scope ?? null, module: definition?.module ?? null,
    owner: definition?.scope === "repository" ? "repository" : featureName ?? null, fingerprint };
  const base = { apiVersion: "repoatlas.decision-preview/v1", status: reconciliation.status, request,
    configurationChanges: reconciliation.changes, candidate: reconciliation.candidate,
    conflicts: reconciliation.conflicts, execution: { status: "not-run" },
    limitations: ["The preview describes configuration requirements, not the number of violations in source.",
      "Automatic application uses the existing plan/validate/apply workflow only for supported transitions."] };
  if (!reconciliation.candidate) return { ...base, outcome: "unresolved", applications: null, requirements: null, validations: null, counts: null, comparedOwners: [], effects: null, consequences: null };
  const beforeReferences = referencesFor(normalizeArchitecture(architecture), paths, featureName, featureNames);
  const afterReferences = referencesFor(normalizeArchitecture(reconciliation.candidate), paths, featureName, featureNames);
  const before = resolveRuleApplications({ references: beforeReferences, rules });
  const after = resolveRuleApplications({ references: afterReferences, rules });
  const applications = compareRuleApplications(before, after);
  const forKind = (kind) => Object.fromEntries(Object.entries(applications).map(([key, entries]) => [key,
    entries.filter((entry) => (entry.after ?? entry.before ?? entry).kind === kind)]));
  const requirements = forKind("rule");
  const validations = forKind("project-validation");
  const count = (comparison) => {
    const entries = [...comparison.enable, ...comparison.disable, ...comparison.change];
    return { controls: new Set(entries.map((entry) => (entry.after ?? entry.before ?? entry).ruleId)).size, applications: entries.length };
  };
  const counts = { rules: count(requirements), validations: count(validations) };
  const effectComparison = comparePolicyEffects(resolveArchitecturePolicyModel({ references: beforeReferences }), resolveArchitecturePolicyModel({ references: afterReferences }));
  const effectSummary = (effect) => effect ? { parameters: effect.parameters, applicability: effect.applicability,
    locations: effect.locations.map(({ path, permission, presence }) => ({ path, permission, presence })) } : null;
  const effects = { apiVersion: effectComparison.apiVersion, changes: effectComparison.changes.filter(({ status }) => status !== "unchanged")
    .map(({ instanceId, definitionId, owner, status, changed, before, after }) => ({ instanceId, definitionId, owner, status, changed,
      before: effectSummary(before), after: effectSummary(after) })) };
  const semantic = applications.enable.length || applications.disable.length || applications.change.length;
  const outcome = semantic ? "requirements-changed" : applications.unresolved.length ? "unresolved"
    : applications.originsOnly.length ? "origins-only" : reconciliation.changes.length ? "config-only" : "unchanged";
  const consequences = {
    structure: compareRecords(structureRecords(beforeReferences), structureRecords(afterReferences)),
    dependencies: compareRecords(collectLibraryIntegrationDependencies(beforeReferences), collectLibraryIntegrationDependencies(afterReferences)),
    reviews: compareRecords(reviewRecords(beforeReferences), reviewRecords(afterReferences)),
  };
  const comparedOwners = [...new Set(beforeReferences.flatMap(({ nodes }) => nodes.map(({ owner }) => owner)))].sort();
  return { ...base, outcome, applications, requirements, validations, counts, comparedOwners, effects, consequences };
}
