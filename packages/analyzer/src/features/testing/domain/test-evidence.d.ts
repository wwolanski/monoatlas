import type { TestingRequirement, TestingSuiteDeclaration, TestingSystemModel, TestingVariant } from "#src/features/architecture/domain/testing-system.js";

export type TestEvidenceTrustStatus = "local" | "verified-ci" | "untrusted" | "unknown";
export interface TestEvidenceFingerprint { readonly algorithm?: "sha256"; readonly value?: string; readonly sha256?: string; readonly inputs?: readonly { readonly path: string; readonly sha256?: string | null; readonly status?: string }[] }
export interface TestEvidenceAttempt { readonly caseId?: string; readonly id?: string; readonly file: string; readonly attempt?: number; readonly status: string; readonly project?: string | null }
export interface TestEvidenceCase { readonly id: string; readonly file: string; readonly status: string; readonly project?: string | null; readonly attempts?: readonly { readonly status: string }[] }
export interface TestExecutionEvidence {
  readonly apiVersion: "monoatlas.test-run/v1";
  readonly suiteId: string;
  readonly variantId: string;
  readonly runId: string;
  readonly runGroupId?: string;
  readonly runner: { readonly id: string; readonly version: string };
  readonly status: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly fingerprint: TestEvidenceFingerprint;
  readonly observedFingerprint?: TestEvidenceFingerprint;
  readonly observedFingerprints?: readonly TestEvidenceFingerprint[];
  readonly inputsUnchanged?: boolean;
  readonly trust?: { readonly status: TestEvidenceTrustStatus };
  readonly shards?: readonly { readonly id: string; readonly status: string }[];
  readonly discovery: {
    readonly level: "files" | "cases" | "dynamic" | "unknown";
    readonly selectedFiles: readonly string[];
    readonly expectedFiles?: readonly string[];
    readonly cases?: readonly { readonly id: string; readonly file: string; readonly project?: string | null; readonly expectedStatus?: string }[];
  };
  readonly cases?: readonly TestEvidenceCase[];
  readonly attempts?: readonly TestEvidenceAttempt[];
  readonly errors?: readonly Readonly<Record<string, unknown>>[];
  readonly [key: string]: unknown;
}
export interface TestExecutionEvaluation {
  readonly status: "passed" | "failed" | "execution-error" | "insufficient" | "configuration-error";
  readonly passed: boolean;
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
  readonly errors: readonly Readonly<Record<string, unknown>>[];
  readonly observedCases?: number;
  readonly fingerprint?: string | null;
}
export interface TestCoverageSource { readonly path: string; readonly role: string; readonly sha256?: string }
export interface TestCoverageReport {
  readonly fingerprint?: TestEvidenceFingerprint;
  readonly files: readonly (Readonly<Record<string, unknown>> & { readonly path: string })[];
  readonly tool?: Readonly<Record<string, unknown>>;
  readonly format?: string;
}
export interface TestCoverageEvaluation {
  readonly status: "not-required" | "insufficient" | "stale" | "observed" | "observed-without-opportunities";
  readonly passed: boolean;
  readonly metrics: Readonly<Record<string, number | null>> | null;
  readonly missing: readonly string[];
  readonly limitations: readonly string[];
  readonly findings?: readonly { readonly ruleId: "TEST-032" | "TEST-033"; readonly status: string; readonly passed: boolean | null; readonly missing: readonly string[] }[];
  readonly exclusions?: readonly { readonly path: string; readonly reason: string; readonly matched: readonly string[] }[];
}
export function evaluateTestExecution(input: {
  readonly suite: TestingSuiteDeclaration;
  readonly variant: TestingVariant;
  readonly evidence: TestExecutionEvidence | null;
  readonly expectedFingerprint?: TestEvidenceFingerprint;
  readonly quarantine?: readonly Readonly<Record<string, unknown>>[];
  readonly allowFlaky?: boolean;
  readonly now?: string;
}): TestExecutionEvaluation;
export function evaluateTestDiscovery(input: { readonly suite?: TestingSuiteDeclaration; readonly discovery?: Readonly<Record<string, unknown>>; readonly modeledFiles?: readonly string[] }): Readonly<Record<string, unknown>>;
export function evaluateTestCoverage(input: {
  readonly policy?: TestingSuiteDeclaration["coverage"];
  readonly sources: readonly TestCoverageSource[];
  readonly report: TestCoverageReport;
  readonly expectedFingerprint?: TestEvidenceFingerprint;
}): TestCoverageEvaluation;
export function mergeTestCoverageReports(reports: readonly TestCoverageReport[]): TestCoverageReport | (Readonly<Record<string, unknown>> & { readonly status: string; readonly files: readonly [] });
export function evaluateBehaviorRequirements(input: {
  readonly requirements: readonly TestingRequirement[];
  readonly tests: readonly Readonly<Record<string, unknown>>[];
  readonly runs: readonly Readonly<Record<string, unknown>>[];
  readonly review?: readonly Readonly<Record<string, unknown>>[];
  readonly now?: string;
}): Readonly<Record<string, unknown>>;
export function aggregateTestRuns(runs: readonly TestExecutionEvidence[], suiteId: string, variantId: string): TestExecutionEvidence | null;
export function evaluateTestingGate(input: {
  readonly system: TestingSystemModel;
  readonly gateId: string;
  readonly runs: readonly TestExecutionEvidence[];
  readonly expectedFingerprint?: TestEvidenceFingerprint;
  readonly expectedFingerprints?: Readonly<Record<string, TestEvidenceFingerprint>>;
  readonly selectedScope?: "all" | "selected" | "affected";
  readonly now?: string;
}): Readonly<Record<string, unknown>>;
