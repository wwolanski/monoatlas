import { canonicalJson } from "#src/features/architecture/domain/canonical-json.js";
import { compareConfigurationChanges } from "#src/features/architecture/domain/decision-preview.js";
import { collectLibraryIntegrationDependencies } from "#src/features/architecture/domain/library-integrations.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";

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
  return [{ ...reference, moduleRecord: reference.moduleRecord.map((module) => module.scope === "feature" ? { ...module, enabled: false } : module),
    nodes: reference.nodes.filter(({ owner }) => owner === "repository"),
    decisionRecord: reference.decisionRecord.filter(({ scope }) => scope === "repository"),
    extensionRecord: reference.extensionRecord.filter(({ scope }) => scope === "repository") }];
}

/** Compare complete effective contracts; observations and execution remain separate. */
export function compareArchitectureContracts({ before: previous, after: candidate, paths = {}, featureName,
  featureNames = [], beforeFeatureNames = featureNames, afterFeatureNames = featureNames,
  includeCandidateModel = false,
  configurationChanges = compareConfigurationChanges(previous, candidate, null, new Map(), []) }, {
  resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects,
}) {
  const beforeReferences = referencesFor(normalizeArchitecture(previous.architecture), paths, featureName, beforeFeatureNames);
  const afterReferences = referencesFor(normalizeArchitecture(candidate.architecture), paths, featureName, afterFeatureNames);
  const beforeRules = previous.rules ?? {};
  const afterRules = candidate.rules ?? {};
  const before = resolveRuleApplications({ references: beforeReferences, rules: beforeRules });
  const after = resolveRuleApplications({ references: afterReferences, rules: afterRules });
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
  const candidatePolicy = resolveArchitecturePolicyModel({ references: afterReferences });
  const effectComparison = comparePolicyEffects(resolveArchitecturePolicyModel({ references: beforeReferences }), candidatePolicy);
  const effectSummary = (effect) => effect ? { parameters: effect.parameters, applicability: effect.applicability,
    locations: effect.locations.map(({ path, permission, presence }) => ({ path, permission, presence })) } : null;
  const effects = { apiVersion: effectComparison.apiVersion, changes: effectComparison.changes.filter(({ status }) => status !== "unchanged")
    .map(({ instanceId, definitionId, owner, status, changed, before, after }) => ({ instanceId, definitionId, owner, status, changed,
      before: effectSummary(before), after: effectSummary(after) })) };
  const semantic = applications.enable.length || applications.disable.length || applications.change.length;
  const outcome = semantic ? "requirements-changed" : applications.unresolved.length ? "unresolved"
    : applications.originsOnly.length ? "origins-only" : configurationChanges.length ? "config-only" : "unchanged";
  const consequences = {
    structure: compareRecords(structureRecords(beforeReferences), structureRecords(afterReferences)),
    dependencies: compareRecords(collectLibraryIntegrationDependencies(beforeReferences), collectLibraryIntegrationDependencies(afterReferences)),
    reviews: compareRecords(reviewRecords(beforeReferences), reviewRecords(afterReferences)),
  };
  const comparedOwners = [...new Set([...beforeReferences, ...afterReferences].flatMap(({ nodes }) => nodes.map(({ owner }) => owner)))].sort();
  return { apiVersion: "monoatlas.architecture-contract-comparison/v1", outcome, configurationChanges,
    applications, requirements, validations, counts, comparedOwners, effects, consequences,
    ...(includeCandidateModel ? { candidateModel: { applications: after.applications, effects: candidatePolicy.effects } } : {}),
    execution: { status: "not-run" }, limitations: ["The comparison describes configuration requirements, not violations in source."] };
}
