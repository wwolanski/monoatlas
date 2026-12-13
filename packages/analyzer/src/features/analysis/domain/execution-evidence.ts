import type { Executor } from "#src/features/analysis/domain/evidence-plan.js";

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
  status: ExecutionStatus;
  scope: Scope;
  error?: { message: string; kind?: string } | string;
}

type RecordInput = Omit<ExecutionRecord, "scope"> & {
  scope: Omit<Scope, "paths"> & { paths?: readonly string[] };
};

export function createExecutionEvidence(records: ExecutionRecord[] = []): {
  apiVersion: "monoatlas.execution/v1";
  records: ExecutionRecord[];
} {
  return { apiVersion: "monoatlas.execution/v1", records };
}

export function createExecutionRecord({ executor, ruleId, status, scope, error }: RecordInput): ExecutionRecord {
  return {
    executor: { ...executor },
    ...(ruleId === undefined ? {} : { ruleId }),
    status,
    scope: {
      kind: scope.kind,
      paths: [...new Set(scope.paths ?? [])].sort(),
      coverage: scope.coverage,
      description: scope.description,
    },
    ...(error ? { error } : {}),
  };
}

export const repositoryScope = (description: string): Scope => ({
  kind: "repository", paths: [], coverage: "unknown", description,
});
