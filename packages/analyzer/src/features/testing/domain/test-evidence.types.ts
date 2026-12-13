export type TestEvidenceTrustStatus = "local" | "verified-ci" | "untrusted" | "unknown";

export interface TestEvidenceFingerprint {
  readonly algorithm?: "sha256";
  readonly value?: string;
  readonly sha256?: string;
  readonly inputs?: readonly { readonly path: string; readonly sha256?: string | null; readonly status?: string }[];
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
  readonly findings?: readonly { readonly ruleId: "TEST-032" | "TEST-033"; readonly status: string; readonly passed: boolean | null; readonly missing: readonly string[] }[];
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
  readonly execution?: { readonly status?: unknown; readonly startedAt?: unknown; readonly finishedAt?: unknown; readonly result?: unknown } | null;
  readonly runner?: { readonly id?: unknown; readonly version?: unknown } | null;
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
