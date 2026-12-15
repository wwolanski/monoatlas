export {
  aggregateTestRuns, evaluateBehaviorRequirements, evaluateTestCoverage, evaluateTestDiscovery,
  evaluateTestExecution, evaluateTestingGate, mergeTestCoverageReports,
} from "#src/features/testing/domain/test-evidence.js";
export type { TestCoverageEvaluation, TestCoverageReport, TestCoverageSource, TestEvidenceAttempt, TestEvidenceCase, TestEvidenceFingerprint, TestEvidenceTrustStatus, TestExecutionEvaluation, TestExecutionEvidence, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
