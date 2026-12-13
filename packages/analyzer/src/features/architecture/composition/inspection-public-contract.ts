import {
  previewRepositoryHttpRuntimeOptions as implementPreviewRepositoryHttpRuntimeOptions,
  getRepositoryModelReference as implementGetRepositoryModelReference,
  inspectRepositoryModelPath as implementInspectRepositoryModelPath,
  inspectRepositoryModelReference as implementInspectRepositoryModelReference,
} from "#src/features/architecture/composition/repository-model.js";
import type {
  AuthoredRepositoryConfig,
} from "#src/features/architecture/domain/owner-architecture-config.js";
import type {
  OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionDefinition, RepositoryModelIssue, RepositoryOwner,
  RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection,
} from "#src/features/architecture/domain/repository-model.js";
import type {
  RuleApplicationComparison,
} from "#src/features/rules/index.js";

export interface OwnerHttpRuntimeOptionPreview {
  readonly apiVersion: "monoatlas.owner-http-runtime-preview/v1";
  readonly version: 1;
  readonly changes: readonly { readonly id: OwnerHttpRuntimeOptionId; readonly path: string;
    readonly before: unknown; readonly after: unknown; readonly source: "application-declaration" | "explicitly-disabled";
    readonly definition: OwnerHttpRuntimeOptionDefinition }[];
  readonly issues: readonly RepositoryModelIssue[];
  readonly ruleApplications: RuleApplicationComparison | null;
  readonly target: { readonly owner: RepositoryOwner; readonly entry: string; readonly manifest: string | null } | null;
}

export const previewRepositoryHttpRuntimeOptions = implementPreviewRepositoryHttpRuntimeOptions as (config: RepositoryModelConfig | AuthoredRepositoryConfig, applicationId: string, proposed: unknown) => OwnerHttpRuntimeOptionPreview;

export const publicGetRepositoryModelReference: (config: unknown, options?: { readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelReference = implementGetRepositoryModelReference;

export const inspectRepositoryModelPath: (config: unknown, path: string, observation?: { readonly directories?: readonly string[] | null; readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelInspection = implementInspectRepositoryModelPath;

export const publicInspectRepositoryModelReference: (reference: RepositoryModelReference, path: string, observation?: { readonly directories?: readonly string[] | null }) => RepositoryModelInspection = implementInspectRepositoryModelReference;
