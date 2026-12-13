import type { ArchitectureInput, ReferenceArchitecturePaths, ArchitectureScope, ResolvedPolicyEffect } from "#src/features/architecture/index.js";
import type { RuleApplication, RuleApplicationComparison } from "#src/features/rules/index.js";

export interface DecisionCandidateModel {
  readonly applications: readonly RuleApplication[];
  readonly effects: readonly ResolvedPolicyEffect[];
}

/** Shared effective-contract difference used by decision previews and change plans. */
export interface ArchitectureContractComparison {
  readonly candidateModel?: DecisionCandidateModel;
  readonly apiVersion: "monoatlas.architecture-contract-comparison/v1";
  readonly outcome: "requirements-changed" | "origins-only" | "config-only" | "unchanged" | "unresolved";
  readonly configurationChanges: readonly {
    readonly path: string; readonly operation: "add" | "replace" | "remove";
    readonly before: unknown; readonly after: unknown; readonly requested: boolean; readonly reason: string;
  }[];
  readonly applications: RuleApplicationComparison;
  readonly requirements: RuleApplicationComparison;
  readonly validations: RuleApplicationComparison;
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
export interface ArchitectureDecisionPreview {
  /** Complete candidate observations, including inactive checks; null for an invalid candidate. */
  readonly candidateModel: DecisionCandidateModel | null;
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
  readonly applications: RuleApplicationComparison | null;
  readonly requirements: RuleApplicationComparison | null;
  readonly validations: RuleApplicationComparison | null;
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

/** Internal composition port shared by previews and workspace planning. */
export function compareArchitectureContracts(input: {
  readonly before: { readonly architecture: ArchitectureInput; readonly rules?: Readonly<Record<string, unknown>> };
  readonly after: { readonly architecture: ArchitectureInput; readonly rules?: Readonly<Record<string, unknown>> };
  readonly paths?: Partial<ReferenceArchitecturePaths>;
  readonly featureName?: string;
  readonly featureNames?: readonly string[];
  readonly beforeFeatureNames?: readonly string[];
  readonly afterFeatureNames?: readonly string[];
  readonly configurationChanges?: readonly DecisionConfigurationChange[];
  readonly includeCandidateModel?: boolean;
}): ArchitectureContractComparison;

export function previewArchitectureDecision(input: DecisionPreviewInput): ArchitectureDecisionPreview;
