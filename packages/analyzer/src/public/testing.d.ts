import type { RepositoryModelConfig } from "#src/features/architecture/domain/repository-model.js";
import type { TestingSystemModel } from "#src/features/architecture/domain/testing-system.js";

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
export function inspectTestingSystem(options?: TestingOperationOptions): Promise<TestingOperationReport>;
export function discoverTestingSystem(options?: TestingOperationOptions): Promise<TestingOperationReport>;
export function runTestingSystem(options?: TestingOperationOptions): Promise<TestingOperationReport>;
export function verifyTestingEvidence(options?: TestingOperationOptions): Promise<TestingOperationReport>;
export function importTestingEvidence(options?: TestingOperationOptions): Promise<TestingOperationReport>;
