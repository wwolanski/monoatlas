const evidenceExecutor = Object.freeze({ provider: "monoatlas", integration: "native", rule: "test-evidence" });

/** Explicit test evidence operations; these are user-invoked ports, not repository analysis stages. */
export const testingOperations = Object.freeze([
  Object.freeze({ operation: "inspect", useCase: "inspect", executor: evidenceExecutor, ruleIds: ["TEST-028", "TEST-029"] }),
  Object.freeze({ operation: "discover", useCase: "discover", executor: evidenceExecutor, ruleIds: ["TEST-028", "TEST-029", "TEST-030"] }),
  Object.freeze({ operation: "run", useCase: "run", executor: evidenceExecutor, ruleIds: ["TEST-030", "TEST-031", "TEST-032", "TEST-033"] }),
  Object.freeze({ operation: "verify", useCase: "verify", executor: evidenceExecutor, ruleIds: ["TEST-031", "TEST-032", "TEST-033", "TEST-034"] }),
  Object.freeze({ operation: "importEvidence", useCase: "importEvidence", executor: evidenceExecutor, ruleIds: ["TEST-034"] }),
]);

export const testingOperationExecutors = Object.freeze([
  Object.freeze({ ...evidenceExecutor, operations: Object.freeze(testingOperations.map(({ operation }) => operation)) }),
]);
