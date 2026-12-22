import type { ExecutionRecord, Scope } from "#src/features/analysis/domain/execution-evidence.types.js";

type RecordInput = Omit<ExecutionRecord, "scope"> & {
  scope: Omit<Scope, "paths"> & { paths?: readonly string[] };
};

export function createExecutionEvidence(records: ExecutionRecord[] = []): {
  apiVersion: "monoatlas.execution/v1";
  records: ExecutionRecord[];
} {
  return { apiVersion: "monoatlas.execution/v1", records };
}

export function createExecutionRecord({ executor, ruleId, ruleApplicationId, status, scope, error }: RecordInput): ExecutionRecord {
  return {
    executor: { ...executor },
    ...(ruleId === undefined ? {} : { ruleId }),
    ...(ruleApplicationId === undefined ? {} : { ruleApplicationId }),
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
