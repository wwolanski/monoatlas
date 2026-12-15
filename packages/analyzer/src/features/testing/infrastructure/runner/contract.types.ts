import type { TestingParticipant } from "#src/features/architecture/index.js";
import type { RunnerFingerprint, RunnerSuite, RunnerVariant } from "#src/features/testing/application/ports/out/types/test-runner-port.js";
import type { TestEvidenceAttempt, TestExecutionBudgetEvidence, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import type { TEST_RUN_API_VERSION } from "#src/features/testing/infrastructure/runner/contract.js";
import type { ProcessResult } from "#src/features/testing/infrastructure/runner/process.types.js";

export interface RunnerIdentity { id: string; version: string | null; manifest?: string }

export interface RunnerCase {
  id: string; file: string; title: string; project?: string | null; expectedStatus?: string; focused?: boolean;
}

export interface RunnerAttempt extends TestEvidenceAttempt {
  caseId: string; attempt: number; title?: string; durationMs?: number; error?: string; suiteAttempt?: number; runnerRunId?: string;
}

export interface RunnerError { code?: string; phase: string; message: string; file?: string; details?: { stdout: string; stderr: string } }

export interface RunnerCoverage {
  status: string; reason?: string; files?: readonly object[]; format?: string; fingerprint?: RunnerFingerprint | null; limitations?: readonly string[];
}

export interface RunReportInput {
  suite: RunnerSuite;
  variant: RunnerVariant;
  runner: RunnerIdentity;
  fingerprint: RunnerFingerprint;
  discovery: { level: string; selectedFiles: string[]; cases: RunnerCase[]; expectedFiles: readonly string[] };
  attempts: RunnerAttempt[];
  processResult: Pick<ProcessResult, "runId" | "status" | "exitCode" | "startedAt" | "finishedAt">;
  coverage?: RunnerCoverage;
  errors?: RunnerError[];
  limitations?: string[];
  capabilities?: { id: string; status: string; reason?: string }[];
  focused?: boolean | null;
  retryPolicy?: { declared: number; observed: number } | null;
  observedFingerprint?: RunnerFingerprint | null;
  inputsUnchanged?: boolean | null;
  runnerInputChanges?: object | null;
  executionProfile?: VitestExecutionProfileEvidence | null;
  executionProfiles?: readonly VitestExecutionProfileEvidence[];
  executionBudget?: TestExecutionBudgetEvidence;
  executionSummary?: { durationMs: number | null; discoveredTests: number | null; executedTests: number | null };
  tool?: RunnerIdentity;
}

export interface RunScope {
  suiteId: string;
  owner: RunnerSuite["owner"];
  variantId: string;
  shard: string;
  participants: (Pick<TestingParticipant, "kind" | "owner" | "resource" | "deployment"> & { id?: string })[];
}

export type RunReport = Pick<RunReportInput, "runner" | "fingerprint" | "discovery" | "attempts" | "executionProfile" | "executionProfiles" | "executionBudget"> & {
  apiVersion: typeof TEST_RUN_API_VERSION;
  runId: string;
  scope: RunScope;
  observedFingerprint: RunnerFingerprint | null;
  inputsUnchanged: boolean | null;
  runnerInputChanges?: object;
  errors: RunnerError[];
  execution: Omit<RunReportInput["processResult"], "runId"> & { result: string } & Partial<NonNullable<RunReportInput["executionSummary"]>>;
  coverage: RunnerCoverage;
  capabilities: NonNullable<RunReportInput["capabilities"]>;
  focused: boolean | null;
  retryPolicy: NonNullable<RunReportInput["retryPolicy"]>;
  tool: RunnerIdentity;
  limitations: string[];
}
