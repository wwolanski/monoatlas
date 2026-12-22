import {
  type ArchitecturePolicyModel, collectLibraryIntegrationDependencies, compareConfigurationChanges,
  createReferenceArchitecture, normalizeArchitecture, type NormalizedArchitecture,
  type ReferenceArchitecture, type ResolvedPolicyEffect, type RepositoryModel, type StyleIntegrityContract,
} from "#src/features/architecture/index.js";
import { canonicalJson } from "#src/features/architecture/primitives.js";
import type {
  ApplicationChanges, ApplicationIdentity, DomainArchitectureContractComparison, ContractComparisonInput,
} from "#src/features/changes/domain/decision-preview.types.js";
import type { comparePolicyEffects } from "#src/features/changes/domain/policy-comparison.js";

interface RuleApplicationModel { applications: readonly ApplicationIdentity[] }

interface ComparisonServices {
  resolveRuleApplications(this: void, input: { references: ReferenceArchitecture[]; rules: Readonly<Record<string, unknown>> }): RuleApplicationModel;
  compareRuleApplications(this: void, before: RuleApplicationModel, after: RuleApplicationModel): ApplicationChanges;
  resolveArchitecturePolicyModel(this: void, input: { references: ReferenceArchitecture[] }): ArchitecturePolicyModel;
  comparePolicyEffects: typeof comparePolicyEffects;
  resolveUiPolicies(this: void, model: RepositoryModel): { applications: readonly ApplicationIdentity[]; catalog: readonly StyleIntegrityContract[] };
}

function compareRecords(before: Record<string, unknown>, after: Record<string, unknown>) {
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys.filter((key) => canonicalJson(before[key]) !== canonicalJson(after[key])).map((key) => ({
    id: key, before: before[key] ?? null, after: after[key] ?? null,
  }));
}

function structureRecords(references: ReferenceArchitecture[]) {
  return Object.fromEntries(references.flatMap(({ nodes }) => nodes.map((node) => [JSON.stringify([node.owner, node.nodeId]),
    Object.fromEntries((["path", "owner", "nodeId", "kind", "presence", "requirement", "role", "module"] as const).filter((key) => node[key] !== undefined).map((key) => [key, node[key]]))])));
}

function reviewRecords(references: ReferenceArchitecture[]) {
  return Object.fromEntries(references.flatMap((reference) => reference.policyBindings.flatMap((policy) =>
    policy.checks.filter(({ kind }) => kind === "review").map((check) => [JSON.stringify([reference.nodes.find(({ role }) => role === "feature")?.owner ?? "repository", policy.id]), check]))));
}

function referencesFor(architecture: NormalizedArchitecture, paths: ContractComparisonInput["paths"], featureName: string | undefined, featureNames: readonly string[]): ReferenceArchitecture[] {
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
  includeCandidateModel = false, repositoryModels,
  configurationChanges = compareConfigurationChanges(previous, candidate, undefined, new Map(), []) }: ContractComparisonInput, {
  resolveRuleApplications, compareRuleApplications, resolveArchitecturePolicyModel, comparePolicyEffects, resolveUiPolicies,
}: ComparisonServices): DomainArchitectureContractComparison {
  const beforeReferences = referencesFor(normalizeArchitecture(previous.architecture), paths, featureName, beforeFeatureNames);
  const afterReferences = referencesFor(normalizeArchitecture(candidate.architecture), paths, featureName, afterFeatureNames);
  const beforeRules = previous.rules ?? {};
  const afterRules = candidate.rules ?? {};
  const before = resolveRuleApplications({ references: beforeReferences, rules: beforeRules });
  const after = resolveRuleApplications({ references: afterReferences, rules: afterRules });
  const uiBefore = repositoryModels ? resolveUiPolicies(repositoryModels.before) : null;
  const uiAfter = repositoryModels ? resolveUiPolicies(repositoryModels.after) : null;
  const applications = compareRuleApplications(
    { ...before, applications: [...before.applications, ...(uiBefore?.applications ?? [])] },
    { ...after, applications: [...after.applications, ...(uiAfter?.applications ?? [])] });
  const forKind = (kind: ApplicationIdentity["kind"]): ApplicationChanges => {
    const matches = (entry: ApplicationChanges["change"][number]) => (entry.after ?? entry.before)?.kind === kind;
    return {
      enable: applications.enable.filter((entry) => entry.kind === kind),
      disable: applications.disable.filter((entry) => entry.kind === kind),
      change: applications.change.filter(matches),
      originsOnly: applications.originsOnly.filter(matches),
      unresolved: applications.unresolved.filter(matches),
      unchanged: applications.unchanged.filter(matches),
    };
  };
  const requirements = forKind("rule");
  const validations = forKind("project-validation");
  const count = (comparison: ApplicationChanges) => {
    const entries = [...comparison.enable, ...comparison.disable, ...comparison.change];
    return { controls: new Set(entries.map((entry) => entry.ruleId)).size, applications: entries.length };
  };
  const counts = { rules: count(requirements), validations: count(validations) };
  const candidatePolicy = resolveArchitecturePolicyModel({ references: afterReferences });
  const effectComparison = comparePolicyEffects(resolveArchitecturePolicyModel({ references: beforeReferences }), candidatePolicy);
  const effectSummary = (effect: ResolvedPolicyEffect | null) => effect ? { parameters: effect.parameters, applicability: effect.applicability,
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
    ...(uiBefore && uiAfter && (uiBefore.catalog.length || uiAfter.catalog.length) ? { uiContracts: compareRecords(
      Object.fromEntries(uiBefore.catalog.map((item) => [JSON.stringify([item.owner, item.kind, item.name]), item])),
      Object.fromEntries(uiAfter.catalog.map((item) => [JSON.stringify([item.owner, item.kind, item.name]), item]))) } : {}),
  };
  const comparedOwners = [...new Set([...beforeReferences, ...afterReferences].flatMap(({ nodes }) => nodes.map(({ owner }) => owner)))].sort();
  return { apiVersion: "monoatlas.architecture-contract-comparison/v1", outcome, configurationChanges,
    applications, requirements, validations, counts, comparedOwners, effects, consequences,
    ...(includeCandidateModel ? { candidateModel: { applications: [...after.applications, ...(uiAfter?.applications ?? [])], effects: candidatePolicy.effects } } : {}),
    execution: { status: "not-run" }, limitations: ["The comparison describes configuration requirements, not violations in source."] };
}
