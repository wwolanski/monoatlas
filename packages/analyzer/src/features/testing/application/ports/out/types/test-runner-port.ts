import type { TestingSuiteDeclaration, TestingVariant, VitestPolicy } from "#src/features/architecture/index.js";
import type { TestEvidenceFingerprint, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";

export interface RunnerSuite extends TestingSuiteDeclaration {
  expectedFiles?: readonly string[];
  fingerprintInputs?: readonly string[];
  fingerprintRoots?: readonly string[];
  lockfile?: string;
  manifest?: string;
  nodeOptions?: readonly string[];
}
export type RunnerVariant = Partial<TestingVariant> & { shard?: string | { current: number; total: number } };
export type FingerprintInput = NonNullable<TestEvidenceFingerprint["inputs"]>[number];
export interface RunnerFingerprint {
  value?: string | null;
  fingerprint?: string;
  algorithm?: string;
  inputs?: readonly FingerprintInput[];
}
type Measure = <T>(phase: string, operation: () => Promise<T>, metadata?: Record<string, unknown>) => Promise<T>;
export interface RunnerOptions {
  root: string;
  suite: RunnerSuite;
  variant?: RunnerVariant;
  /** Enabled only for a v2 declaration with an explicit Vitest policy. */
  vitestPolicy?: VitestPolicy | null;
  signal?: AbortSignal;
  expectedFingerprint?: string | RunnerFingerprint;
  measure?: Measure;
}

/** Discovery and execution share an invocation contract and return an identifiable suite report. */
export type TestRunnerPort = (options: RunnerOptions) => Promise<{
  runId: string;
  scope: { suiteId: string; variantId: string; shard: string };
  discovery: { selectedFiles: readonly string[]; cases: readonly { id: string; file: string }[] };
  execution: { status: string; result: string };
  executionProfile?: VitestExecutionProfileEvidence | null;
  executionProfiles?: readonly VitestExecutionProfileEvidence[];
  errors: readonly { phase: string; message: string }[];
}>;
