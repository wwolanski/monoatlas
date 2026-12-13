import type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";
import {
  previewRepositoryHttpRuntimeOptions as implementPreviewRepositoryHttpRuntimeOptions,
  getRepositoryModelReference as implementGetRepositoryModelReference,
  inspectRepositoryModelPath as implementInspectRepositoryModelPath,
  inspectRepositoryModelReference as implementInspectRepositoryModelReference,
} from "#src/features/architecture/composition/repository-model.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection } from "#src/features/architecture/domain/repository-model.types.js";

export const previewRepositoryHttpRuntimeOptions = implementPreviewRepositoryHttpRuntimeOptions as (config: RepositoryModelConfig | AuthoredRepositoryConfig, applicationId: string, proposed: unknown) => OwnerHttpRuntimeOptionPreview;

export const publicGetRepositoryModelReference: (config: unknown, options?: { readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelReference = implementGetRepositoryModelReference;

export const inspectRepositoryModelPath: (config: unknown, path: string, observation?: { readonly directories?: readonly string[] | null; readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelInspection = implementInspectRepositoryModelPath;

export const publicInspectRepositoryModelReference: (reference: RepositoryModelReference, path: string, observation?: { readonly directories?: readonly string[] | null }) => RepositoryModelInspection = implementInspectRepositoryModelReference;
