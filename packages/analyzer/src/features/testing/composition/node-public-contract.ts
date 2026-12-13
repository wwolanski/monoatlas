import type {
  RepositoryModelConfig, TestingSystemModel,
} from "#src/features/architecture/index.js";
import {
  inspectTestingSystem as implementInspectTestingSystem,
  discoverTestingSystem as implementDiscoverTestingSystem,
  runTestingSystem as implementRunTestingSystem,
  verifyTestingEvidence as implementVerifyTestingEvidence,
  importTestingEvidence as implementImportTestingEvidence,
} from "#src/features/testing/composition/testing-system.js";

export interface TestingOperationOptions {
  readonly root?: string;
  readonly config?: RepositoryModelConfig;
  readonly suite?: string;
  readonly variant?: string;
  readonly gate?: string;
  /** Run every required gate variant even when fresh passing receipts exist. */
  readonly force?: boolean;
  readonly onProgress?: (event: { readonly phase: string; readonly suiteId?: string; readonly variantId?: string; readonly shard?: string }) => void;
  readonly filename?: string;
  readonly evidence?: unknown;
  /** Explicit receipt directory outside the analyzed repository. */
  readonly evidenceDirectory?: string;
  readonly signal?: AbortSignal;
  readonly scope?: "all" | "selected" | "affected";
  /** Trusted integration code verifies attestation; input JSON never grants trust. */
  readonly verifyImported?: (evidence: unknown) => Promise<boolean> | boolean;
}

export interface TestingInputChanges {
  readonly before: string;
  readonly after: string;
  readonly added: readonly string[];
  readonly removed: readonly string[];
  readonly modified: readonly string[];
  readonly metadataChanged: boolean;
}

export interface TestingOperationReport {
  readonly apiVersion: string;
  readonly status: string;
  readonly exitCode: 0 | 1 | 2 | 3;
  readonly passed?: boolean;
  readonly system?: TestingSystemModel;
  readonly fingerprint?: Readonly<Record<string, unknown>>;
  readonly freshness?: { readonly status: string };
  /** Files and metadata changed across the repository checkpoints that invalidated the session. */
  readonly inputChanges?: TestingInputChanges;
  readonly trust?: { readonly status: string; readonly source?: string };
  readonly files?: readonly Readonly<Record<string, unknown>>[];
  readonly suites?: readonly Readonly<Record<string, unknown>>[];
  readonly runs?: readonly Readonly<Record<string, unknown>>[];
  /** One result per executed or reused suite variant, with its shard runs. */
  readonly results?: readonly Readonly<Record<string, unknown>>[];
  readonly session?: { readonly staticAnalyses: number; readonly variants: number; readonly runnerConcurrency: number };
  readonly performance?: Readonly<Record<string, unknown>>;
  readonly findings?: readonly Readonly<Record<string, unknown>>[];
  readonly errors?: readonly Readonly<Record<string, unknown>>[];
  readonly limitations?: readonly unknown[];
}

export const inspectTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementInspectTestingSystem;

export const discoverTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementDiscoverTestingSystem;

export const runTestingSystem: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementRunTestingSystem;

export const verifyTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementVerifyTestingEvidence;

export const importTestingEvidence: (options?: TestingOperationOptions) => Promise<TestingOperationReport> = implementImportTestingEvidence;
