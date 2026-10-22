const EXECUTION_EVIDENCE_API_VERSION = "repoatlas.execution/v1";

// These are the executor identities currently invoked by analyzeRepository.
// Keep this list aligned with the corresponding registry executor declarations.
export const EXECUTABLE_CHECKS = Object.freeze([
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "reference-structure" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "source-directory" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "file-lines" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "test-only-public-export" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "client-test-layout" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "client-test-tooling" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "library-dependencies" }),
  Object.freeze({ provider: "repoatlas", integration: "native", rule: "react-platform" }),
  Object.freeze({ provider: "typescript", integration: "library", rule: "tsc" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "files" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "exports" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "types" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "enumMembers" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "duplicates" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "dependencies" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "devDependencies" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "unlisted" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "unresolved" }),
  Object.freeze({ provider: "knip", integration: "cli", rule: "cycles" }),
  Object.freeze({ provider: "repoatlas", integration: "repository-check", rule: "type-locality" }),
  Object.freeze({ provider: "eslint", integration: "command", rule: "eslint" }),
]);

export function createExecutionEvidence(records = []) {
  return {
    apiVersion: EXECUTION_EVIDENCE_API_VERSION,
    records,
  };
}

export function createExecutionRecord({ executor, status, scope, error }) {
  return {
    executor: { ...executor },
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
