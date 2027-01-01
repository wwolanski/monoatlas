export { extensionRuleApplications } from "#src/features/architecture/composition/extension-rule-applications.js";
export { sourceLintApplications } from "#src/features/architecture/composition/source-lint-applications.js";
export { matchesSourceLintFile } from "#src/features/architecture/domain/source-lint.js";
export { projectOwnerArchitectureChoices } from "#src/features/architecture/composition/owner-architecture-choices.js";
export { getRepositoryModelReference, projectModelReference } from "#src/features/architecture/composition/repository-model.js";
export { getRepositoryDesignCoverage } from "#src/features/architecture/composition/repository-path-policy.js";
export { inspectRepositoryModelReference } from "#src/features/architecture/composition/repository-path-inspection.js";
export {
  publicPreviewRepositoryHttpRuntimeOptions,
  publicGetRepositoryModelReference,
  publicInspectRepositoryModelPath,
  publicInspectRepositoryModelReference,
  publicGetDeclaredPortAdapterRelations,
  publicGetArchitectureOptions,
  publicGetNodeInspection,
  publicResolveArchitecturePath,
  publicExtensionRelationships,
  publicGetSeedExampleAvailability,
  publicGetSeedExclusionReason,
} from "#src/features/architecture/composition/inspection-public-contract.js";
export type { OwnerHttpRuntimeOptionPreview } from "#src/features/architecture/composition/inspection-public-contract.types.js";

export { resolveUiPolicies } from "#src/features/architecture/composition/ui-policy.js";
export { resolveConfigurationChoices } from "#src/features/architecture/composition/configuration-choices.js";
export type { ConfigurationChoiceQuery, ConfigurationResolution } from "#src/features/architecture/composition/configuration-choices.types.js";
