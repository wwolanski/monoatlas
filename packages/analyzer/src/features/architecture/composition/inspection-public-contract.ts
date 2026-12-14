import type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";
import {
  previewRepositoryHttpRuntimeOptions,
  getRepositoryModelReference,
  inspectRepositoryModelPath,
  inspectRepositoryModelReference,
} from "#src/features/architecture/composition/repository-model.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection } from "#src/features/architecture/domain/repository-model.types.js";

export const publicPreviewRepositoryHttpRuntimeOptions = previewRepositoryHttpRuntimeOptions as (config: RepositoryModelConfig | AuthoredRepositoryConfig, applicationId: string, proposed: unknown) => OwnerHttpRuntimeOptionPreview;

export const publicGetRepositoryModelReference: (config: unknown, options?: { readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelReference = getRepositoryModelReference;

export const publicInspectRepositoryModelPath: (config: unknown, path: string, observation?: { readonly directories?: readonly string[] | null; readonly ownerConfigurationVersion?: 2 | 3 }) => RepositoryModelInspection = inspectRepositoryModelPath;

export const publicInspectRepositoryModelReference: (reference: RepositoryModelReference, path: string, observation?: { readonly directories?: readonly string[] | null }) => RepositoryModelInspection = inspectRepositoryModelReference;
