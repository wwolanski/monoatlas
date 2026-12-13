import type {
  RepositoryOwner, PortAdapterGraph, RepositoryModelConfig, AuthoredRepositoryConfig,
  RepositoryDesign,
} from "#src/features/architecture/index.js";
import {
  readAnalysisReviewReport as implementReadAnalysisReviewReport,
  compareRepositoryDesigns as implementCompareRepositoryDesigns,
} from "#src/features/inspection/domain/repository-review.js";

export type ReviewEvidenceStatus = "observed" | "not-run" | "unknown" | "error" | "disabled" | "excepted" | "stale";

export interface AnalysisReviewFingerprintComparison {
  readonly status: "current" | "stale" | "unknown";
  readonly expected: string | null;
  readonly actual: string | null;
}

export interface AnalysisReviewGraphs {
  readonly imports: {
    readonly apiVersion: "monoatlas.review-import-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly edges: readonly Readonly<Record<string, unknown>>[];
    readonly unknown: readonly unknown[];
    readonly errors: readonly unknown[];
    readonly provenance: "analysis.graph.edges" | null;
  };
  readonly allowedDependencies: {
    readonly apiVersion: "monoatlas.review-allowed-dependencies/v1";
    readonly status: "declared" | "unknown";
    readonly declarations: readonly {
      readonly owner: RepositoryOwner;
      readonly packageId: string | null;
      readonly packageName: string | null;
      readonly allowedDependencies: readonly string[] | null;
      readonly status: "declared" | "unrestricted" | "unknown";
      readonly provenance: string;
    }[];
  };
  readonly ports: {
    readonly apiVersion: "monoatlas.review-ports-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly sources: readonly { readonly provenance: string; readonly graph: Readonly<Record<string, unknown>> }[];
  };
  readonly api: {
    readonly apiVersion: "monoatlas.review-api-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly entries: readonly unknown[];
    readonly declarationEntries: readonly unknown[];
    readonly unknown: readonly unknown[];
    readonly errors: readonly unknown[];
    readonly provenance: "analysis.graph.packageContractFacts" | null;
  };
}

export interface AnalysisReviewProjection {
  readonly apiVersion: "monoatlas.analysis-review/v1";
  readonly status: string;
  readonly validation: { readonly status: "valid" | "invalid"; readonly issues: readonly { readonly code: string; readonly field: string; readonly message: string }[] };
  /** The original CLI report object, preserved without normalization or mutation. */
  readonly report: unknown;
  /** Original input text when imported from a CLI JSON file; identical to report for object input. */
  readonly original: unknown;
  readonly source: {
    readonly apiVersion: string | null;
    readonly analyzerVersion: string | null;
    readonly configFingerprint: string | null;
    readonly inputFingerprint: string | null;
    readonly freshness?: string;
  };
  readonly freshness: { readonly status: "current" | "stale" | "unknown"; readonly configuration: AnalysisReviewFingerprintComparison; readonly input: AnalysisReviewFingerprintComparison };
  readonly graphs: AnalysisReviewGraphs | null;
  readonly analysis: {
    readonly status: string;
    readonly errors: readonly unknown[];
    readonly diagnostics: readonly unknown[];
    readonly execution: unknown;
    readonly coverage: unknown;
    readonly unknown: readonly unknown[];
    readonly limitations: readonly unknown[];
    readonly freshness: unknown;
  } | null;
  readonly execution: { readonly status: "not-run" };
}

export interface RepositoryDesignComparison {
  readonly apiVersion: "monoatlas.repository-design-comparison/v1";
  readonly status: "changed" | "unchanged";
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly changes: readonly Readonly<Record<string, unknown>>[];
  readonly affectedOwners: readonly { readonly kind: string; readonly id: string; readonly owner?: RepositoryOwner; readonly before: RepositoryOwner | null; readonly after: RepositoryOwner | null }[];
  readonly consumers: { readonly before: { readonly status: ReviewEvidenceStatus; readonly edges: readonly Readonly<Record<string, unknown>>[] }; readonly after: { readonly status: ReviewEvidenceStatus; readonly edges: readonly Readonly<Record<string, unknown>>[] } };
  readonly systemImpact: {
    readonly before: { readonly side: "before"; readonly status: "declared" | "not-applicable"; readonly operations: readonly Readonly<Record<string, unknown>>[]; readonly consumers: readonly Readonly<Record<string, unknown>>[] };
    readonly after: { readonly side: "after"; readonly status: "declared" | "not-applicable"; readonly operations: readonly Readonly<Record<string, unknown>>[]; readonly consumers: readonly Readonly<Record<string, unknown>>[] };
  };
  readonly manualTasks: readonly { readonly owner: { readonly kind: string; readonly id?: string; readonly owner?: RepositoryOwner }; readonly status: "planned"; readonly reason: string }[];
  readonly execution: { readonly status: "not-run" };
}

export interface RepositoryDesignGraphs {
  readonly apiVersion: "monoatlas.repository-design-graphs/v1";
  readonly imports: { readonly status: "not-run"; readonly edges: readonly []; readonly unknown: readonly []; readonly provenance: null };
  readonly allowedDependencies: { readonly status: "declared" | "unknown"; readonly declarations: AnalysisReviewGraphs["allowedDependencies"]["declarations"] };
  readonly ports: {
    readonly status: "not-run";
    readonly unitGraphs: readonly { readonly owner: RepositoryOwner; readonly applicationId: string; readonly unitId: string; readonly graph: PortAdapterGraph; readonly provenance: string }[];
    readonly packageGraphs: readonly { readonly owner: RepositoryOwner; readonly packageId: string; readonly feature?: string; readonly graph: PortAdapterGraph; readonly provenance: string }[];
    readonly serverDeclarations: readonly { readonly owner: RepositoryOwner; readonly applicationId: string; readonly unitId: string; readonly enabled: boolean; readonly provenance: string }[];
  };
  readonly api: {
    readonly status: "declared" | "not-applicable";
    readonly nodes: readonly Readonly<Record<string, unknown>>[];
    readonly edges: readonly { readonly kind: "operation-contract" | "consumer-contract"; readonly source: string; readonly target: string; readonly provenance: string }[];
    readonly provenance: "config.system" | null;
  };
  readonly execution: { readonly status: "not-run" };
}

export const publicReadAnalysisReviewReport = implementReadAnalysisReviewReport as (
  report: unknown,
  expected?: { readonly expectedConfigFingerprint?: string; readonly expectedInputRevision?: string },
) => AnalysisReviewProjection;

export const compareRepositoryDesigns = implementCompareRepositoryDesigns as (
  before: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  after: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  options?: { readonly beforeReport?: unknown; readonly afterReport?: unknown; readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
) => RepositoryDesignComparison;
