import {
  architectureDecisionCatalog, decisionPreviewFingerprint, normalizeArchitecture,
  reconcileArchitectureDecision, resolveArchitectureSelections,
} from "#src/features/architecture/index.js";
import type { DomainArchitectureContractComparison, DomainArchitectureDecisionPreview, ContractComparisonInput, DecisionPreviewInput } from "#src/features/changes/domain/decision-preview.types.js";

/** Browser-safe proposal. No source is read, checks run or configuration written. */
export function previewArchitectureDecision({ architecture, paths = {}, decision, value, featureName, featureNames = [], rules = {}, expectedFingerprint }: DecisionPreviewInput, {
  compareArchitectureContracts,
}: { compareArchitectureContracts(this: void, input: ContractComparisonInput): DomainArchitectureContractComparison }): DomainArchitectureDecisionPreview {
  const input = { architecture, paths, rules, featureName: featureName ?? null, featureNames: [...new Set(featureNames)].sort() };
  const fingerprint = decisionPreviewFingerprint(input);
  const definition = architectureDecisionCatalog.decisions[decision];
  if (expectedFingerprint !== undefined && expectedFingerprint !== fingerprint) return {
    apiVersion: "monoatlas.decision-preview/v1", status: "unresolved", outcome: "unresolved",
    request: { decision, value, before: null, after: value, scope: definition?.scope ?? null, module: definition?.module ?? null,
      owner: definition?.scope === "repository" ? "repository" : featureName ?? null, fingerprint },
    configurationChanges: [], candidate: null, candidateModel: null, applications: null, requirements: null, validations: null, counts: null, comparedOwners: [], effects: null, consequences: null,
    conflicts: [{ code: "stale-preview", message: "The preview input changed. Recompute the proposal before using it." }],
    execution: { status: "not-run" }, limitations: [],
  };
  const reconciliation = reconcileArchitectureDecision({ architecture, decision, value, featureName, featureNames });
  const beforeArchitecture = reconciliation.candidate ? normalizeArchitecture(architecture) : null;
  const current = beforeArchitecture && definition ? resolveArchitectureSelections(beforeArchitecture, featureName).decisionRecord.find(({ id }) => id === decision)?.value : null;
  const request = { decision, value, before: current ?? null, after: value, scope: definition?.scope ?? null, module: definition?.module ?? null,
    owner: definition?.scope === "repository" ? "repository" : featureName ?? null, fingerprint };
  const base = { apiVersion: "monoatlas.decision-preview/v1", status: reconciliation.status, request,
    configurationChanges: reconciliation.changes, candidate: reconciliation.candidate,
    conflicts: reconciliation.conflicts, execution: { status: "not-run" },
    limitations: ["The preview describes configuration requirements, not the number of violations in source.",
      "Automatic application uses the existing plan/validate/apply workflow only for supported transitions."] } as const;
  if (!reconciliation.candidate) return { ...base, outcome: "unresolved", candidateModel: null, applications: null, requirements: null, validations: null, counts: null, comparedOwners: [], effects: null, consequences: null };
  const comparison = compareArchitectureContracts({
    before: { architecture: architecture!, rules }, after: { architecture: reconciliation.candidate, rules }, paths, featureName, featureNames,
    configurationChanges: reconciliation.changes, includeCandidateModel: true,
  });
  return { ...base, outcome: comparison.outcome, candidateModel: comparison.candidateModel ?? null, applications: comparison.applications, requirements: comparison.requirements,
    validations: comparison.validations, counts: comparison.counts, comparedOwners: comparison.comparedOwners, effects: comparison.effects, consequences: comparison.consequences };
}
