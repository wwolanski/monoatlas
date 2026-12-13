import type { reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { WorkIdentity } from "#src/features/analysis/domain/work-plan.js";

export type AnalysisRunRecord = ReturnType<typeof reduceAnalysisEvidence> & {
  runId: string;
  planDigest: string;
  jobs: readonly WorkIdentity[];
  attempts: readonly {
    workId: string;
    disposition: string;
    producerId?: string;
    attempts: readonly { attempt: number; lease: string; startedAtMs: number; queueWaitMs: number;
      endedAtMs?: number; reason?: string; error?: { code: string } }[];
  }[];
  eventIds?: {
    bindingIds: Record<string, string>;
    evidenceIds: Record<string, string>;
    assessments: Record<string, string>;
  };
};

export interface AnalysisRunQuery {
  runId?: string;
  owner?: string;
  ruleId?: string;
  applicationId?: string;
  workId?: string;
}

type RunExplanation = {
  runId: string;
  planDigest: string;
  freshness: AnalysisRunRecord["freshness"];
  explanations: {
    application?: AnalysisRunRecord["plan"]["applications"][number];
    obligation?: AnalysisRunRecord["plan"]["obligations"][number];
    assessment: AnalysisRunRecord["assessments"][number];
    bindings: {
      binding?: AnalysisRunRecord["plan"]["bindings"][number];
      job?: WorkIdentity;
      execution?: AnalysisRunRecord["attempts"][number];
      eventId?: string;
    }[];
    evidence: { item?: AnalysisRunRecord["evidence"][number]; eventId?: string }[];
    missing: string[];
    eventId?: string;
  }[];
};

/** Join a trusted local run record without executing checks or recomputing verdicts from a partial trace. */
export function explainAnalysisRun(record: AnalysisRunRecord, query: AnalysisRunQuery = {}): RunExplanation {
  const { runId, planDigest, plan, eventIds } = record;
  if (query.runId !== undefined && query.runId !== runId) throw new RangeError("Run identity mismatch");
  const targets = new Map(plan.obligations.map((item) => [item.obligationId, item]));
  const applications = new Map(plan.applications.map((item) => [item.id, item]));
  const producers = new Map(plan.bindings.map((item) => [item.bindingId, item]));
  const facts = new Map(record.evidence.map((item) => [item.evidenceId, item]));
  const attempts = new Map(record.attempts.map((item) => [item.workId, item]));
  const jobs = new Map(record.jobs.map((item) => [item.workId, item]));
  const explanations = record.assessments.flatMap((assessment) => {
    const { applicationId, obligationId, bindingIds, evidenceIds, ruleId } = assessment;
    if (query.applicationId !== undefined && query.applicationId !== applicationId ||
      query.ruleId !== undefined && query.ruleId !== ruleId) return [];
    const obligation = targets.get(obligationId);
    if (query.owner !== undefined && query.owner !== (obligation?.workspaceId ?? "repository")) return [];
    if (query.workId !== undefined && !bindingIds.some((id) => producers.get(id)?.workId === query.workId)) return [];
    const application = applications.get(applicationId);
    const missing: string[] = [];
    if (!obligation) missing.push(obligationId);
    if (!application) missing.push(applicationId);
    const bindings = bindingIds.map((id) => {
      const binding = producers.get(id);
      if (!binding) missing.push(id);
      const workId = binding?.workId;
      const job = workId ? jobs.get(workId) : undefined;
      const execution = workId ? attempts.get(workId) : undefined;
      if (workId && (!job || !execution)) missing.push(workId);
      return { binding, job, execution, eventId: eventIds?.bindingIds[id] };
    });
    const evidence = evidenceIds.map((id) => {
      const item = facts.get(id);
      if (!item || !bindingIds.includes(item.bindingId)) missing.push(id);
      return { item, eventId: eventIds?.evidenceIds[id] };
    });
    return [{ application, obligation, assessment, bindings, evidence, missing,
      eventId: eventIds?.assessments[bindingIds[0]] }];
  });
  return { runId, planDigest, freshness: record.freshness, explanations };
}
