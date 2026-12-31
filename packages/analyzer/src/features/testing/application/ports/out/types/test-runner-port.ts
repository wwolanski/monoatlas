import type { TestingExecutionPolicy, TestingSuiteDeclaration, TestingSystemModel, TestingVariant, VitestPolicy } from "#src/features/architecture/index.js";
import type { RuntimeEvidence, RuntimeFingerprint, TestCoverageReport, TestEvidenceFingerprint, TestExecutionBudgetEvidence, VitestExecutionProfileEvidence } from "#src/features/testing/domain/test-evidence.types.js";
import type { diffTestingInputs } from "#src/features/testing/domain/testing-input-diff.js";

export interface RunnerSuite extends TestingSuiteDeclaration {
  expectedFiles?: readonly string[];
  fingerprintInputs?: readonly string[];
  fingerprintRoots?: readonly string[];
  lockfile?: string;
  manifest?: string;
  nodeOptions?: readonly string[];
  respectGitignore?: boolean;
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
  /** Resolved v3 policy; when omitted, the declaration on `suite` is used. */
  executionPolicy?: TestingExecutionPolicy | null;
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
  execution: { status: string; result: string; exitCode?: number | null; durationMs?: number | null;
    discoveredTests?: number | null; executedTests?: number | null };
  executionProfile?: VitestExecutionProfileEvidence | null;
  executionProfiles?: readonly VitestExecutionProfileEvidence[];
  executionBudget?: TestExecutionBudgetEvidence;
  errors: readonly { phase: string; message: string }[];
}>;

export type Snapshot = RuntimeFingerprint & { value: string; execution?: unknown };

type ScenarioFacts = { requirementRefs?: readonly string[] };

export interface InventoryFile {
  path: string;
  role: string;
  owner?: string | null;
  executable?: boolean;
  sha256?: string;
  scenario?: { facts?: ScenarioFacts | null } | null;
  scenarioFacts?: ScenarioFacts | null;
}

export interface TestInvocation {
  root: string;
  system: TestingSystemModel;
  suite: TestingSuiteDeclaration;
  variant: TestingVariant & { shard: string };
  /** The profile and suite policy are independent choices. */
  executionPolicy?: TestingSuiteDeclaration["executionPolicy"];
  vitestPolicy?: VitestPolicy | null;
  signal?: AbortSignal;
  expectedFingerprint: Snapshot;
  inventory?: readonly InventoryFile[];
}

export interface RunScope { suiteId: string; variantId: string; shard: string }
export type Run = RuntimeEvidence & {
  runnerFingerprint?: RuntimeFingerprint | null;
  inputChanges?: ReturnType<typeof diffTestingInputs>;
  scope?: Partial<RunScope>;
  tool?: object | null;
  coverage?: { files?: readonly object[]; format?: string; data?: TestCoverageReport | null } | null;
};
export type Receipt = Run & { apiVersion: string; runId: string };

/** Execute an application invocation with its resolved system and evidence inputs. */
export interface TestSuiteRunnerPort {
  discoverTestSuite(input: TestInvocation): Receipt | Promise<Receipt>;
  runTestSuite(input: TestInvocation): Receipt | Promise<Receipt>;
}
