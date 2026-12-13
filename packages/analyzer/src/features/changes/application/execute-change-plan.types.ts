import type { ChangeIssue, ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

export type Verification = { ok: boolean; diagnostics?: unknown; errors?: unknown; unknown?: unknown; summary?: unknown; providerSummary?: unknown; execution?: unknown; coverage?: unknown };

export interface ExecutionResult {
  apiVersion: string;
  root: string;
  planId?: string;
  status: string;
  dryRun: boolean;
  ok: boolean;
  issues: ChangeIssue[];
  verification: { status: string; reason?: string; tasks?: ChangePlan["tasks"]; command?: string } & Partial<Verification>;
  journal?: string;
  alreadyApplied?: boolean;
  operations?: ChangePlan["operations"];
}
