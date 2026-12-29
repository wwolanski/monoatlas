import type { TestingBudget, VitestPolicy } from "#src/features/architecture/index.js";
import type { TestBudgetDecision } from "#src/features/testing/domain/test-budget.types.js";

export type TestEvidenceTrustStatus = "local" | "verified-ci" | "untrusted" | "unknown";

export interface TestEvidenceFingerprint {
  readonly algorithm?: "sha256";
  readonly value?: string;
  readonly sha256?: string;
  readonly inputs?: readonly { readonly path: string; readonly sha256?: string | null; readonly status?: string }[];
}

/** Runtime profile emitted by the Vitest adapter for one suite/variant/shard/project execution.
 * @public
 */
interface VitestExecutionProfileEvidenceV1 {
  readonly schemaVersion: 1;
  readonly identity: {
    readonly runId: string;
    readonly suiteId: string;
    readonly variantId: string;
    readonly shard: string;
    readonly projectId: string | null;
  };
  readonly inputFingerprint: string | null;
  readonly runnerVersion: string | null;
  readonly adapterVersion: string | null;
  readonly settings: {
    readonly pool: string | null;
    readonly isolate: boolean | null;
    readonly fileParallelism: boolean | null;
    readonly sequenceConcurrent: boolean | null;
    readonly maxWorkers: number | string | null;
    readonly maxConcurrency: number | null;
  };
  readonly coverageMode: string | null;
  readonly complete: boolean;
  readonly modules?: readonly {
    readonly moduleId: string;
    readonly startedAtMs: number;
    readonly endedAtMs: number;
  }[];
  readonly limitations?: readonly string[];
}

/** Version 2 binds resolved settings and module observations to the run identity above. */
interface VitestExecutionProfileEvidenceV2 extends Omit<VitestExecutionProfileEvidenceV1, "schemaVersion" | "modules"> {
  readonly schemaVersion: 2;
  readonly modules?: readonly {
    readonly moduleId: string;
    readonly startedAtMs: number;
    readonly endedAtMs: number;
  }[];
  readonly environment: {
    readonly declared: string | null;
    readonly project: { readonly value: string | null; readonly source: string | null };
    readonly observation: "complete" | "partial" | "unavailable";
    readonly modules: readonly { readonly moduleId: string; readonly environment: string | null }[];
  };
  readonly execution?: {
    readonly exitCode: number | null;
    readonly durationMs: number | null;
    readonly discoveredTests: number | null;
    readonly executedTests: number | null;
  };
}

export type VitestExecutionProfileEvidence = VitestExecutionProfileEvidenceV1 | VitestExecutionProfileEvidenceV2;

/** Per-shard receipt for the selected budget decision and the arguments actually applied. */
export interface TestExecutionBudgetEvidence {
  readonly schemaVersion: 1;
  readonly identity: {
    readonly runId: string;
    readonly suiteId: string;
    readonly variantId: string;
    readonly shard: string;
    readonly projectId: string | null;
  };
  /** Sizing inputs from the declared suite policy, kept beside the resolved decision. */
  readonly budget: TestingBudget | null;
  readonly decision: TestBudgetDecision;
  readonly applied: { readonly maxWorkers: number | null; readonly maxConcurrency: number | null };
  /** Measurements are telemetry only; a configured limit is not an active process count. */
  readonly measurements?: { readonly activeWorkers: number | null; readonly activeConcurrency: number | null };
  readonly limitations?: readonly string[];
}

/** @public */
export type VitestExecutionPolicyRuleId = "TEST-046" | "TEST-047" | "TEST-048" | "TEST-049" | "TEST-053" | "TEST-054" | "TEST-055";

/** @public */
export interface VitestExecutionPolicyFinding {
  readonly ruleId: VitestExecutionPolicyRuleId;
  readonly suiteId: string;
  readonly variantId: string;
  readonly shard: string;
  readonly projectId: string | null;
  readonly owner?: string;
  readonly status: "observed" | "violation" | "unavailable" | "stale" | "execution-error";
  readonly passed: boolean | null;
  readonly expected: unknown;
  readonly observed?: unknown;
  readonly reason?: string;
  readonly runId?: string;
  readonly message?: string;
  readonly enabled?: boolean;
  readonly severity?: string;
  readonly excepted?: boolean;
  readonly controlPath?: string;
}

/** @public */
export interface VitestExecutionPolicyEvaluation {
  readonly status: "not-applicable" | "passed" | "warning" | "failed" | "insufficient" | "stale" | "execution-error";
  readonly passed: boolean;
  readonly findings: readonly VitestExecutionPolicyFinding[];
  readonly limitations: readonly string[];
  readonly policy?: VitestPolicy | null;
}

export interface TestEvidenceAttempt {
  readonly caseId?: string;
  readonly id?: string;
  readonly file: string;
  readonly attempt?: number;
  readonly status: string;
  readonly project?: string | null;
}

export interface TestEvidenceCase {
  readonly id: string;
  readonly file: string;
  readonly status: string;
  readonly project?: string | null;
  readonly attempts?: readonly { readonly status: string; readonly attempt?: number }[];
}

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
  readonly executionProfile?: VitestExecutionProfileEvidence | null;
  readonly executionProfiles?: readonly VitestExecutionProfileEvidence[];
  readonly executionBudget?: TestExecutionBudgetEvidence | null;
  readonly executionBudgets?: readonly TestExecutionBudgetEvidence[];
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
  readonly errors?: readonly EvidenceError[];
  readonly [key: string]: unknown;
}

export interface TestExecutionEvaluation {
  readonly status: "passed" | "failed" | "execution-error" | "insufficient" | "configuration-error";
  readonly passed: boolean;
  readonly reasons: readonly string[];
  readonly limitations: readonly string[];
  readonly errors: readonly EvidenceError[];
  readonly observedCases?: number;
  readonly fingerprint?: string | null;
}

export interface TestCoverageSource { readonly path: string; readonly role: string; readonly sha256?: string }

export interface TestCoverageReport<Fingerprint = TestEvidenceFingerprint> {
  readonly fingerprint?: Fingerprint;
  readonly files: readonly CoverageFile[];
  readonly tool?: Readonly<Record<string, unknown>>;
  readonly format?: string;
}

export interface TestCoverageEvaluation {
  readonly status: "not-required" | "insufficient" | "stale" | "observed" | "observed-without-opportunities";
  readonly passed: boolean;
  readonly metrics: Readonly<Record<string, number | null>> | null;
  readonly missing: readonly string[];
  readonly limitations: readonly string[];
  readonly findings?: readonly { readonly ruleId: "TEST-032" | "TEST-033"; readonly message: string; readonly status: string; readonly passed: boolean | null; readonly missing: readonly string[] }[];
  readonly exclusions?: readonly { readonly path: string; readonly reason: string; readonly matched: readonly string[] }[];
}

export type EvidenceError = Readonly<Record<string, unknown>> & { readonly code?: string; readonly phase?: string };

type CoverageMetric = "lines" | "branches" | "functions" | "statements";

export type CoverageFile = Record<string, unknown> & {
  readonly path: string;
  readonly sourceHash?: string;
  readonly sourceMapVersion?: string | number | null;
  readonly hits?: Partial<Record<CoverageMetric, Record<string, number>>>;
  readonly lines?: { readonly covered: number; readonly total: number };
  readonly branches?: { readonly covered: number; readonly total: number };
  readonly functions?: { readonly covered: number; readonly total: number };
  readonly statements?: { readonly covered: number; readonly total: number };
};

export type RuntimeTestAttempt = { readonly project?: string | null; readonly caseId?: string; readonly id?: string; readonly file?: string | null; readonly status: string; readonly attempt?: number };

export type RuntimeTestCase = { readonly id?: string; readonly caseId?: string; readonly file?: string | null; readonly status: string;
  readonly attempt?: number; readonly attempts?: readonly RuntimeTestAttempt[]; readonly project?: string | null };

export type RuntimeFingerprint = Omit<TestEvidenceFingerprint, "algorithm" | "value"> & { algorithm?: string; value?: string | null };

export type RuntimeEvidence = {
  readonly runGroupId?: string;
  readonly shard?: unknown;
  readonly provenance?: unknown;
  readonly apiVersion?: unknown;
  readonly suiteId?: unknown;
  readonly variantId?: unknown;
  readonly runId?: unknown;
  readonly status?: unknown;
  readonly startedAt?: unknown;
  readonly finishedAt?: unknown;
  readonly result?: unknown;
  readonly scope?: { readonly suiteId?: unknown; readonly variantId?: unknown; readonly shard?: unknown };
  readonly execution?: { readonly status?: unknown; readonly startedAt?: unknown; readonly finishedAt?: unknown; readonly result?: unknown;
    readonly exitCode?: unknown; readonly durationMs?: unknown; readonly discoveredTests?: unknown; readonly executedTests?: unknown } | null;
  readonly runner?: { readonly id?: unknown; readonly version?: unknown } | null;
  readonly executionProfile?: VitestExecutionProfileEvidence | null;
  readonly executionProfiles?: readonly VitestExecutionProfileEvidence[];
  readonly executionBudget?: TestExecutionBudgetEvidence | null;
  readonly executionBudgets?: readonly TestExecutionBudgetEvidence[];
  readonly fingerprint?: RuntimeFingerprint | null;
  readonly observedFingerprint?: RuntimeFingerprint | null;
  readonly observedFingerprints?: readonly RuntimeFingerprint[];
  readonly inputsUnchanged?: boolean | null;
  readonly trust?: { readonly status?: unknown; readonly source?: string };
  readonly shards?: readonly { readonly id?: unknown; readonly status?: unknown }[];
  readonly capabilities?: readonly { readonly id: string; readonly status?: string; readonly source?: string; readonly reason?: string; readonly reasons?: readonly unknown[] }[];
  readonly focused?: boolean | null;
  readonly discovery?: { readonly level?: string; readonly selectedFiles?: readonly (string | null)[];
    readonly expectedFiles?: readonly (string | null)[]; readonly cases?: readonly { readonly id: string; readonly file: string | null; readonly project?: string | null; readonly expectedStatus?: string }[] };
  readonly cases?: readonly RuntimeTestCase[];
  readonly attempts?: readonly RuntimeTestAttempt[];
  readonly errors?: readonly {phase?: string; code?: string; message?: string}[];
};
