const EXECUTION_EVIDENCE_API_VERSION = "monoatlas.execution/v1";

export function createExecutionEvidence(records = []) {
  return {
    apiVersion: EXECUTION_EVIDENCE_API_VERSION,
    records,
  };
}

export function createExecutionRecord({ executor, ruleId, status, scope, error }) {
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

export const repositoryScope = (description) => ({
  kind: "repository", paths: [], coverage: "unknown", description,
});
