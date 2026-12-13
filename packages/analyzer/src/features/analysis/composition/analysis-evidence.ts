import { identity } from "#src/features/analysis/domain/evidence-plan.js";
import type { EvidencePlan } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { RunObservation } from "#src/features/analysis/domain/run-types.types.js";

export function* explainAnalysisEvidence(plan: EvidencePlan, reduced?: ReturnType<typeof reduceAnalysisEvidence>): Generator<RunObservation> {
  const obligations = new Map(plan.obligations.map((item) => [item.obligationId, item]));
  if (!reduced) {
    const origins = new Map(plan.applications.map((policy) =>
      [policy.id, policy.origins.map((source) => identity("origin", source))]));
    for (const binding of plan.bindings) {
      const obligation = obligations.get(binding.obligationId);
      if (!obligation) throw new TypeError("Unknown obligation");
      yield { type: binding.reason ? "BINDING_SKIPPED" : "BINDING_SELECTED", bindingIds: [binding.bindingId],
        applicationId: binding.applicationId, rule: obligation.ruleId, owner: obligation.workspaceId ?? "repository",
        executor: binding.executor.rule, targetSlice: obligation.kind, originIds: origins.get(binding.applicationId) ?? [],
        control: obligation.controls.enabled ? "enabled" : "disabled", reason: binding.reason ?? "SELECTED",
        ...(binding.workId ? { workId: binding.workId } : {}) };
    }
    return;
  }
  const evidence = new Map(reduced.evidence.map((entry) => [entry.evidenceId, entry]));
  for (const result of reduced.assessments) {
    const obligation = obligations.get(result.obligationId);
    if (!obligation) throw new TypeError("Unknown assessment target");
    const common = { applicationId: result.applicationId, rule: result.ruleId, owner: obligation.workspaceId ?? "repository",
      scope: obligation.kind, freshness: reduced.freshness };
    for (const id of result.evidenceIds) {
      const entry = evidence.get(id);
      if (!entry) throw new TypeError("Missing evidence reference");
      yield { ...common, type: "EVIDENCE_COMMITTED", gaps: [], reason: "SUCCESS", workId: entry.workId, bindingIds: [entry.bindingId],
        evidenceIds: [id], ...(entry.provenance.attempt ? { attempt: entry.provenance.attempt } : {}),
        ...(entry.provenance.producerId ? { producerDigest: entry.provenance.producerId } : {}) };
    }
    yield { ...common, type: "ASSESSMENT_RECORDED", bindingIds: result.bindingIds, evidenceIds: result.evidenceIds,
      ...(result.verdict ? { verdict: result.verdict } : {}), reason: result.reason, gaps: result.gaps };
  }
}
