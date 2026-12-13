import type { reduceAnalysisEvidence } from "#src/features/analysis/domain/evidence-reduction.js";
import type { WorkIdentity } from "#src/features/analysis/domain/work-plan.types.js";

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
