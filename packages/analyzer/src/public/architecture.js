export {
  TESTING_SYSTEM_RULE_IDS, TestingSystemError, applicationCatalog, applicationsConfigSchema,
  architectureConfigSchema, architectureConfigSchemas, architectureDecisionCatalog,
  authorOwnerArchitecture, authorRepositoryConfiguration, authoredRepositoryConfigSchema,
  authoredRepositoryConfigSchema as repositoryConfigSchema, changeExploration, choiceLocation,
  clientTestingCatalog, collectLibraryIntegrationDependencies, compareExplorations,
  configureInventoryReservationExample, createReferenceArchitecture, createRepositoryDesign,
  createServerArchitecture, createServerHttp, createServerSchedule, createServerWorkers,
  createSystemSeedDesign, decisionExplanationNode, evaluateImportBoundaryPolicies, evaluateTestingFacts,
  evaluateTestingSourceRoots, evaluateTestingSystemFile, explainArchitectureChoice,
  explainArchitectureControl, exploreArchitecture, extensionRelationships,
  getArchitectureImportProjection, getArchitectureOptions, getArchitecturePolicyInspection,
  getArchitecturePolicyProjection, getChoiceGuide, getChoiceOptionGuide,
  getDeclaredPortAdapterRelations, getDisabledHttpRuntimeOptions, getHttpRuntimeOptionsDefinition,
  getNodeInspection, getRoleGuide, getSeedExampleAvailability, getSeedExclusionReason,
  getTestingCapabilities, getTestingSystemProjection, importBoundaryPolicyCatalog, inspectTestFile,
  isArchitectureDecisionVisible, isRepositoryDesign, libraryIntegrationCatalog, materializeArchitecture,
  materializeRepositoryConfig, normalizeApplications, normalizeArchitecture, normalizeClientTesting,
  normalizePackageTesting, normalizeScaffolding, normalizeSeedSelection, ownerArchitectureSchemas,
  packageArchitecturePaths, packageLayerDefaults, previewHttpRuntimeOptions, projectOwnerArchitecture,
  proposeTestingSystem, readRepositoryConfiguration, readRepositoryDesign,
  reconcileArchitectureDecision, renderPackageBlueprint, repositoryConfigurationCatalog,
  repositoryModelCatalog, repositoryModelConfigSchema, resolveApplicationPaths,
  resolveArchitectureImportModel, resolveArchitecturePath, resolveClientApplication,
  resolveClientTesting, resolveLibraryIntegrations, resolvePackageTesting, resolveRepositoryModel,
  resolveRepositoryOwner, resolveTestingFileOwner, resolveTestingSystem, serverModuleBoundaryPaths,
  setArchitectureExtension, testingSystemCatalog, testingSystemConfigSchema,
  validateArchitectureCatalog, validateExplicitArchitecture, validateHttpRuntimeOptions,
  validateImportBoundaryCatalog, validateLibraryIntegrationCatalog, validatePolicyEffectDefinitions,
  validatePolicyEffectInstances, validateRepositoryModelConfig, validateTestingSystemConfig,
} from "#src/features/architecture/index.js";
export { compareRuleApplications, getRepositoryRuleLocations, getRuleGuide, getRuleInspection } from "#src/features/rules/index.js";
export {
  compareArchitectureChange, compareArchitectureTransitions, previewArchitectureDecision,
} from "#src/features/changes/preview.js";
export { resolveRuleApplications } from "#src/features/rules/applications.js";
export {
  getPolicyEffectMetadata, getRuleArchitectureMetadata, resolveArchitecturePolicyModel,
  validatePolicyEffectRegistry,
} from "#src/features/architecture/policies.js";
export { comparePolicyEffects } from "#src/features/changes/comparison.js";
export { compareRepositoryDesigns, getControlCoverage, readAnalysisReviewReport } from "#src/features/inspection/index.js";
export {
  createRepositorySeedProject, createSeedDesign, createSeedDesignFromPreset, createSeedProject,
  createServerSeedDesign, createServerSeedProject, createSystemIntegrationPlan, createSystemSeedProject,
  getArchitectureSeedPlan, getSeedCatalogFingerprint,
} from "#src/features/seed/index.js";

export { seedRuntimeCatalog, systemIntegrationCatalog } from "#src/features/architecture/catalogs.js";

export { getSeedPresets } from "#src/features/seed/presets.js";
export { compareAnalysisReports } from "#src/features/analysis/comparison.js";
export { getRepositoryDesignGraphs } from "#src/features/inspection/review.js";
export { getRepositoryDesignCoverage, getRepositoryModelReference, inspectRepositoryModelPath, inspectRepositoryModelReference, previewRepositoryHttpRuntimeOptions } from "#src/features/architecture/inspection.js";
export { generatedTestSuite as createGeneratedTestingSuite } from "#src/features/seed/generation.js";
export { evaluateTestExecution, evaluateTestDiscovery, evaluateTestCoverage, evaluateBehaviorRequirements, evaluateTestingGate, aggregateTestRuns, mergeTestCoverageReports } from "#src/features/testing/index.js";

export { CONSUMER_TYPESCRIPT_VERSION } from "#src/features/architecture/primitives.js";
