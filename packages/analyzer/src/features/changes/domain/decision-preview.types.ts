import type { ArchitectureInput, ReferenceArchitecturePaths, ArchitectureScope, ResolvedPolicyEffect, RepositoryModel } from "#src/features/architecture/index.js";
export interface ApplicationIdentity {
  readonly ruleId: string;
  readonly kind: "rule" | "project-validation";
  readonly owner?: string | null;
}
interface ApplicationChange {
  readonly ruleId: string;
  readonly before: ApplicationIdentity | null;
  readonly after: ApplicationIdentity | null;
}
export interface ApplicationChanges {
  readonly enable: readonly ApplicationIdentity[];
  readonly disable: readonly ApplicationIdentity[];
  readonly change: readonly ApplicationChange[];
  readonly originsOnly: readonly ApplicationChange[];
  readonly unresolved: readonly ApplicationChange[];
  readonly unchanged: readonly ApplicationChange[];
}

interface DecisionCandidateModel<A extends ApplicationIdentity = ApplicationIdentity> {
  readonly applications: readonly A[];
  readonly effects: readonly ResolvedPolicyEffect[];
}

/** Shared effective-contract difference used by decision previews and change plans. */
export interface DomainArchitectureContractComparison<A extends ApplicationIdentity = ApplicationIdentity, C extends ApplicationChanges = ApplicationChanges> {
  readonly candidateModel?: DecisionCandidateModel<A>;
  readonly apiVersion: "monoatlas.architecture-contract-comparison/v1";
  readonly outcome: "requirements-changed" | "origins-only" | "config-only" | "unchanged" | "unresolved";
  readonly configurationChanges: readonly {
    readonly path: string; readonly operation: "add" | "replace" | "remove";
    readonly before: unknown; readonly after: unknown; readonly requested: boolean; readonly reason: string;
  }[];
  readonly applications: C;
  readonly requirements: C;
  readonly validations: C;
  readonly counts: { readonly rules: { readonly controls: number; readonly applications: number }; readonly validations: { readonly controls: number; readonly applications: number } };
  readonly comparedOwners: readonly string[];
  readonly effects: {
    readonly apiVersion: string;
    readonly changes: readonly {
      readonly instanceId: string; readonly definitionId: string; readonly owner: string; readonly status: string;
      readonly changed: readonly string[]; readonly before: unknown; readonly after: unknown;
    }[];
  };
  readonly consequences: {
    readonly structure: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
    readonly dependencies: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
    readonly reviews: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
    readonly uiContracts?: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
  };
  readonly execution: { readonly status: "not-run" };
  readonly limitations: readonly string[];
}

export interface DecisionPreviewConflict {
  readonly code: string;
  readonly message: string;
  readonly owner?: string;
  readonly decision?: string;
  readonly choices?: readonly string[];
}
export interface DecisionConfigurationChange {
  readonly path: string;
  readonly operation: "add" | "replace" | "remove";
  readonly before: unknown;
  readonly after: unknown;
  readonly requested: boolean;
  readonly reason: string;
}
export interface DecisionPreviewInput {
  readonly architecture: ArchitectureInput | null;
  readonly paths?: Partial<ReferenceArchitecturePaths>;
  readonly decision: string;
  readonly value: string;
  readonly featureName?: string;
  readonly featureNames?: readonly string[];
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly expectedFingerprint?: string;
}
export interface ArchitectureDecisionCandidate {
  readonly status: "ready" | "unresolved";
  readonly candidate: ArchitectureInput | null;
  readonly changes: readonly DecisionConfigurationChange[];
  readonly conflicts: readonly DecisionPreviewConflict[];
}
export interface DomainArchitectureDecisionPreview<A extends ApplicationIdentity = ApplicationIdentity, C extends ApplicationChanges = ApplicationChanges> {
  /** Complete candidate observations, including inactive checks; null for an invalid candidate. */
  readonly candidateModel: DecisionCandidateModel<A> | null;
  readonly apiVersion: "monoatlas.decision-preview/v1";
  readonly status: "ready" | "unresolved";
  readonly outcome: "requirements-changed" | "origins-only" | "config-only" | "unchanged" | "unresolved";
  readonly request: {
    readonly decision: string; readonly value: string; readonly before: string | null; readonly after: string;
    readonly scope: ArchitectureScope | null;
    readonly module: string | null; readonly owner: string | null; readonly fingerprint: string;
  };
  readonly candidate: ArchitectureInput | null;
  readonly configurationChanges: readonly DecisionConfigurationChange[];
  readonly conflicts: readonly DecisionPreviewConflict[];
  readonly applications: C | null;
  readonly requirements: C | null;
  readonly validations: C | null;
  readonly counts: { readonly rules: { readonly controls: number; readonly applications: number }; readonly validations: { readonly controls: number; readonly applications: number } } | null;
  readonly comparedOwners: readonly string[];
  readonly effects: {
    readonly apiVersion: string;
    readonly changes: readonly {
      readonly instanceId: string; readonly definitionId: string; readonly owner: string; readonly status: string;
      readonly changed: readonly string[];
      readonly before: unknown; readonly after: unknown;
    }[];
  } | null;
  readonly consequences: {
    readonly structure: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
    readonly dependencies: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
    readonly reviews: readonly { readonly id: string; readonly before: unknown; readonly after: unknown }[];
  } | null;
  readonly execution: { readonly status: "not-run" };
  readonly limitations: readonly string[];
}


export interface ContractComparisonInput {
  /** Full repository models permit comparison of qualified cross-owner UI policies. */
  readonly repositoryModels?: { readonly before: RepositoryModel; readonly after: RepositoryModel };
  readonly before: { readonly architecture: ArchitectureInput; readonly rules?: Readonly<Record<string, unknown>> };
  readonly after: { readonly architecture: ArchitectureInput; readonly rules?: Readonly<Record<string, unknown>> };
  readonly paths?: Partial<ReferenceArchitecturePaths>;
  readonly featureName?: string;
  readonly featureNames?: readonly string[];
  readonly beforeFeatureNames?: readonly string[];
  readonly afterFeatureNames?: readonly string[];
  readonly configurationChanges?: readonly DecisionConfigurationChange[];
  readonly includeCandidateModel?: boolean;
}
