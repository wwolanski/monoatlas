export { createReferenceArchitecture, normalizeArchitecture } from "#src/domain/architecture/reference.js";
export { architectureDecisionCatalog, setArchitectureExtension } from "#src/domain/architecture/decisions.js";
export { materializeArchitecture, validateExplicitArchitecture } from "#src/domain/architecture/explicit-architecture.js";
export { materializeRepositoryConfig, repositoryConfigurationCatalog } from "#src/domain/architecture/repository-configuration.js";
export { validateArchitectureCatalog } from "#src/domain/architecture/validate-catalog.js";
export { architectureConfigSchema } from "#src/domain/architecture/schema.js";
export { repositoryConfigSchema } from "#src/domain/architecture/repository-config-schema.js";
export { getNodeInspection, resolveArchitecturePath } from "#src/domain/architecture/node-inspection.js";
export { importBoundaryPolicyCatalog, validateImportBoundaryCatalog, evaluateImportBoundaryPolicies } from "#src/domain/architecture/import-boundary-policies.js";
export { resolveArchitectureImportModel } from "#src/domain/architecture/import-model.js";
export { getArchitectureImportProjection } from "#src/domain/architecture/import-projection.js";
export { getArchitectureOptions } from "#src/domain/architecture/decision-options.js";
export { getPolicyEffectMetadata, getRuleArchitectureMetadata, validatePolicyEffectRegistry } from "#src/composition/policy-effects.js";
export { resolveArchitecturePolicyModel, getArchitecturePolicyProjection, getArchitecturePolicyInspection, explainArchitectureControl, comparePolicyEffects } from "#src/composition/policy-effects.js";
export { validatePolicyEffectDefinitions, validatePolicyEffectInstances } from "#src/domain/architecture/policy-effect-definitions.js";
export { getControlCoverage } from "#src/domain/architecture/control-coverage.js";
export { getArchitectureSeedPlan } from "#src/composition/architecture.js";
export { getSeedExclusionReason, getSeedExampleAvailability } from "#src/domain/architecture/seed-selection.js";
export { compareArchitectureChange } from "#src/composition/architecture.js";
export { createSeedDesign, createSeedProject, getSeedCatalogFingerprint } from "#src/composition/architecture.js";
export { createSeedDesignFromPreset } from "#src/composition/architecture.js";

export { default as seedRuntimeCatalog } from "#src/domain/architecture/seed-runtime-catalog.json" with { type: "json" };
export { libraryIntegrationCatalog, validateLibraryIntegrationCatalog, resolveLibraryIntegrations, collectLibraryIntegrationDependencies } from "#src/domain/architecture/library-integrations.js";
export { clientTestingCatalog, normalizeClientTesting, resolveClientTesting, normalizePackageTesting, resolvePackageTesting } from "#src/domain/architecture/client-testing.js";
export { applicationCatalog, applicationsConfigSchema, normalizeApplications, resolveClientApplication, resolveApplicationPaths } from "#src/domain/architecture/applications.js";

export { normalizeSeedSelection, normalizeScaffolding } from "#src/domain/architecture/scaffolding.js";
export { getSeedPresets } from "#src/application/seed/seed-presets.js";
