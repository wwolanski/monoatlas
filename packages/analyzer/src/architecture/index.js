export { createReferenceArchitecture, normalizeArchitecture } from "#src/architecture/reference.js";
export { architectureDecisionCatalog, setArchitectureExtension } from "#src/architecture/decisions.js";
export { validateArchitectureCatalog } from "#src/architecture/validate-catalog.js";
export { architectureConfigSchema } from "#src/architecture/schema.js";
export { getNodeInspection, resolveArchitecturePath } from "#src/architecture/node-inspection.js";
export { importBoundaryPolicyCatalog, validateImportBoundaryCatalog, evaluateImportBoundaryPolicies } from "#src/architecture/import-boundary-policies.js";
export { resolveArchitectureImportModel } from "#src/architecture/import-model.js";
export { getArchitectureImportProjection } from "#src/architecture/import-projection.js";
export { getArchitectureOptions } from "#src/architecture/decision-options.js";
export { getControlCoverage } from "#src/architecture/control-coverage.js";
export { getArchitectureSeedPlan } from "#src/architecture/seed-plan.js";
export { getSeedExclusionReason, getSeedExampleAvailability } from "#src/architecture/seed-selection.js";
export { compareArchitectureChange } from "#src/architecture/change-comparison.js";
export { createSeedDesign, createSeedProject, getSeedCatalogFingerprint, normalizeSeedSelection, normalizeScaffolding } from "#src/architecture/seed-project.js";

export { default as seedRuntimeCatalog } from "#src/architecture/seed-runtime-catalog.json" with { type: "json" };
export { libraryIntegrationCatalog, validateLibraryIntegrationCatalog, resolveLibraryIntegrations, collectLibraryIntegrationDependencies } from "#src/architecture/library-integrations.js";
export { clientTestingCatalog, normalizeClientTesting, resolveClientTesting, normalizePackageTesting, resolvePackageTesting } from "#src/architecture/client-testing.js";
export { applicationCatalog, applicationsConfigSchema, normalizeApplications, resolveClientApplication, resolveApplicationPaths } from "#src/architecture/applications.js";
