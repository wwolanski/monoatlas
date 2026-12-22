import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";

type ExecutionStatus =
  | "command-excluded" | "completed" | "failed" | "unknown" | "disabled" | "not-selected"
  | "not-applicable" | "excepted" | "prerequisite-missing";

export interface Scope {
  kind: "paths" | "file" | "repository";
  paths: string[];
  coverage: "observed" | "unknown";
  description: string;
}

export interface ExecutionRecord {
  executor: Executor;
  ruleId?: string;
  ruleApplicationId?: string;
  status: ExecutionStatus;
  scope: Scope;
  error?: { message: string; kind?: string } | string;
}
