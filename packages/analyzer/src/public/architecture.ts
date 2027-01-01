export {
  TESTING_SYSTEM_RULE_IDS, TestingSystemError, publicApplicationCatalog as applicationCatalog,
  publicApplicationsConfigSchema as applicationsConfigSchema,
  publicArchitectureConfigSchema as architectureConfigSchema,
  publicArchitectureConfigSchemas as architectureConfigSchemas,
  architectureDecisionCatalog, authorOwnerArchitecture, uiPresentationPolicyEffects,
  authorRepositoryConfiguration, authoredRepositoryConfigSchema,
  repositoryConfigSchema,
  changeExploration, choiceLocation,
  publicClientTestingCatalog as clientTestingCatalog,
  publicCollectLibraryIntegrationDependencies as collectLibraryIntegrationDependencies,
  compareExplorations,
  createPortableArchitecture, portableArchitectureSchema,
  configureInventoryReservationExample,
  publicCreateReferenceArchitecture as createReferenceArchitecture,
  createRepositoryDesign,
  publicCreateServerArchitecture as createServerArchitecture,
  createServerHttp, createServerSchedule,
  createServerWorkers,
  publicCreateSystemSeedDesign as createSystemSeedDesign,
  decisionExplanationNode,
  evaluateTestingFacts,
  createVitestPolicy, evaluateTestingSourceRoots, evaluateTestingSystemFile, managedVitestSuiteIds,
  explainArchitectureChoice,
  exploreArchitecture,
  getArchitectureImportProjection,
  getPortableArchitectureOptions,
  getChoiceGuide, publicGetChoiceOptionGuide as getChoiceOptionGuide,
  getDisabledHttpRuntimeOptions, getHttpRuntimeOptionsDefinition,
  publicGetRoleGuide as getRoleGuide,
  getTestingCapabilities,
  getTestingSystemProjection, importBoundaryPolicyCatalog,
  inspectTestFile, isArchitectureDecisionVisible,
  publicIsRepositoryDesign as isRepositoryDesign,
  libraryIntegrationCatalog, projectServerDirectories,
  publicMaterializeArchitecture as materializeArchitecture,
  publicMaterializeRepositoryConfig as materializeRepositoryConfig,
  publicNormalizeApplications as normalizeApplications,
  publicNormalizeArchitecture as normalizeArchitecture,
  publicNormalizeClientTesting as normalizeClientTesting,
  publicNormalizePackageTesting as normalizePackageTesting,
  publicNormalizeScaffolding as normalizeScaffolding,
  publicNormalizeSeedSelection as normalizeSeedSelection, ownerArchitectureSchemas,
  publicPackageArchitecturePaths as packageArchitecturePaths,
  packageFeatureRoot,
  publicPackageLayerDefaults as packageLayerDefaults, previewHttpRuntimeOptions,
  projectOwnerArchitecture, proposeTestingSystem, proposeTestingSystemV2, readRepositoryConfiguration,
  readRepositoryDesign,
  publicRenderPackageBlueprint as renderPackageBlueprint,
  publicRepositoryConfigurationCatalog as repositoryConfigurationCatalog, repositoryModelCatalog,
  publicRepositoryModelConfigSchema as repositoryModelConfigSchema,
  publicResolveApplicationPaths as resolveApplicationPaths,
  publicResolveClientApplication as resolveClientApplication,
  publicResolveClientTesting as resolveClientTesting,
  publicResolveLibraryIntegrations as resolveLibraryIntegrations,
  publicResolvePackageTesting as resolvePackageTesting, resolveRepositoryModel,
  resolveRepositoryOwner, resolveTestingExecutionPolicyRuleIds, resolveTestingFileOwner, resolveTestingSystem, resolveVitestPolicy,
  proposeTestingSystemMigration,
  serverModuleBoundaryPaths,
  publicSetArchitectureExtension as setArchitectureExtension, testingExecutionPolicyRuleIds, testingSystemCatalog,
  vitestExecutionPolicyRuleIds,
  testingSystemConfigSchema, publicValidateArchitectureCatalog as validateArchitectureCatalog,
  publicValidateExplicitArchitecture as validateExplicitArchitecture, validateHttpRuntimeOptions,
  publicValidateLibraryIntegrationCatalog as validateLibraryIntegrationCatalog,
  validatePolicyEffectInstances,
  validateRepositoryModelConfig, validateTestingSystemConfig,
} from "#src/features/architecture/index.js";
export type { TestingSystemMigrationChange, TestingSystemMigrationChoice, TestingSystemMigrationProposal } from "#src/features/architecture/index.js";
export {
  publicReconcileArchitectureDecision as reconcileArchitectureDecision,
  compareArchitectureChange,
  compareArchitectureContracts,
  compareArchitectureTransitions,
  previewArchitectureDecision,
} from "#src/features/changes/preview.js";
export {
  compareRuleApplications, getRepositoryRuleLocations, publicGetRuleGuide as getRuleGuide,
  publicGetRuleInspection as getRuleInspection,
} from "#src/features/rules/index.js";
export {
  publicResolveRuleApplications as resolveRuleApplications,
} from "#src/features/rules/applications.js";
export {
  publicGetPolicyEffectMetadata as getPolicyEffectMetadata,
  publicGetRuleArchitectureMetadata as getRuleArchitectureMetadata,
  publicResolveArchitecturePolicyModel as resolveArchitecturePolicyModel,
  publicValidatePolicyEffectRegistry as validatePolicyEffectRegistry,
  publicGetArchitecturePolicyProjection as getArchitecturePolicyProjection,
  publicGetArchitecturePolicyInspection as getArchitecturePolicyInspection,
  publicExplainArchitectureControl as explainArchitectureControl,
  publicValidateImportBoundaryCatalog as validateImportBoundaryCatalog,
  publicEvaluateImportBoundaryPolicies as evaluateImportBoundaryPolicies,
  publicResolveArchitectureImportModel as resolveArchitectureImportModel,
  publicValidatePolicyEffectDefinitions as validatePolicyEffectDefinitions,
} from "#src/features/architecture/policies.js";
export {
  comparePolicyEffects,
} from "#src/features/changes/comparison.js";
export {
  publicCompareRepositoryDesigns as compareRepositoryDesigns,
  publicReadAnalysisReviewReport as readAnalysisReviewReport,
} from "#src/features/inspection/index.js";
export {
  publicGetControlCoverage as getControlCoverage,
  getRepositoryDesignGraphs,
} from "#src/features/inspection/review.js";
export {
  publicCreateRepositorySeedProject as createRepositorySeedProject,
  publicCreateSeedDesign as createSeedDesign,
  createSeedDesignFromPreset,
  publicCreateSeedProject as createSeedProject,
  publicCreateServerSeedDesign as createServerSeedDesign,
  publicCreateServerSeedProject as createServerSeedProject,
  publicCreateSystemIntegrationPlan as createSystemIntegrationPlan,
  publicCreateSystemSeedProject as createSystemSeedProject,
  publicGetArchitectureSeedPlan as getArchitectureSeedPlan,
  getSeedCatalogFingerprint,
} from "#src/features/seed/index.js";
export {
  publicSeedRuntimeCatalog as seedRuntimeCatalog,
  publicSystemIntegrationCatalog as systemIntegrationCatalog,
} from "#src/features/architecture/catalogs.js";
export {
  getSeedPresets,
} from "#src/features/seed/presets.js";
export {
  publicCompareAnalysisReports as compareAnalysisReports,
} from "#src/features/analysis/comparison.js";
export {
  getRepositoryDesignCoverage,
  publicGetRepositoryModelReference as getRepositoryModelReference,
  publicInspectRepositoryModelPath as inspectRepositoryModelPath,
  publicInspectRepositoryModelReference as inspectRepositoryModelReference,
  publicPreviewRepositoryHttpRuntimeOptions as previewRepositoryHttpRuntimeOptions,
  publicGetDeclaredPortAdapterRelations as getDeclaredPortAdapterRelations,
  publicGetArchitectureOptions as getArchitectureOptions,
  publicGetNodeInspection as getNodeInspection,
  publicResolveArchitecturePath as resolveArchitecturePath,
  publicExtensionRelationships as extensionRelationships,
  publicGetSeedExampleAvailability as getSeedExampleAvailability,
  publicGetSeedExclusionReason as getSeedExclusionReason,
} from "#src/features/architecture/inspection.js";
export {
  generatedTestSuite as createGeneratedTestingSuite,
} from "#src/features/seed/generation.js";
export {
  evaluateTestExecution, evaluateTestDiscovery, evaluateTestCoverage, evaluateBehaviorRequirements,
  evaluateTestingGate, aggregateTestRuns, mergeTestCoverageReports,
} from "#src/features/testing/index.js";
export {
  CONSUMER_TYPESCRIPT_VERSION,
} from "#src/features/architecture/primitives.js";
export type {
  AddFeatureApplicationScope, ApplicationChangeScope, ApplicationDeclaration, Applications,
  ArchitectureBlueprintDefinition, ArchitectureBoundaryShape, ArchitectureChangeComparison,
  ArchitectureChangeObservation, ArchitectureChangeRequest, ArchitectureChangeScope,
  ArchitectureChoiceOption, ArchitectureConfigurationCategory, ArchitectureContentKind,
  ArchitectureContractChangeRequest, ArchitectureContractTransition, ArchitectureControlExplanation,
  ArchitectureCoverage, ArchitectureDecisionCatalog, ArchitectureDecisionDefinition,
  ArchitectureDecisionOption, ArchitectureDecisionRecord, ArchitectureExtensionDefinition,
  ArchitectureExtensionRecord, ArchitectureFeatureSelections, ArchitectureFileRequirement,
  ArchitectureFlow, ArchitectureFlowDefinition, ArchitectureImportContext,
  ArchitectureImportExplicitPortPolicy, ArchitectureImportModel, ArchitectureImportPortAdapterPolicy,
  ArchitectureImportProjection, ArchitectureImportStatus, ArchitectureImportTarget, ArchitectureInput,
  ArchitectureJsonSchema, ArchitectureLayer, ArchitectureLayerPaths, ArchitectureModuleDefinition,
  ArchitectureModuleRecord, ArchitectureNodeContribution, ArchitectureNodeInspection,
  ArchitectureNodeKind, ArchitectureNodePresence, ArchitectureOptionReason, ArchitectureOptions,
  ArchitectureOrigin, ArchitecturePathResolution, ArchitecturePolicyBinding,
  ArchitecturePolicyCheckDefinition, ArchitecturePolicyDefinition, ArchitecturePolicyInspection,
  ArchitecturePolicyModel, ArchitecturePolicyProjection, ArchitecturePortTransitionPreview,
  ArchitecturePresetDefinition, ArchitecturePresetRecord, ArchitecturePresetSelection,
  ArchitectureRecordScope, ArchitectureRecordSource, ArchitectureReferenceNode, ArchitectureRequirement,
  ArchitectureScope, ArchitectureSeedEntry, ArchitectureSeedPlan, ArchitectureSeedSelection,
  ArchitectureSelections, ArchitectureStatePolicy, ArchitectureTransitionLocation,
  ArchitectureValueChange, AuthoredClientArchitecture, AuthoredHttpArchitecture,
  AuthoredPackageArchitecture, AuthoredRepositoryConfig, AuthoredServerArchitecture,
  ClientTestingOptions, ClientTestingPlan, ConfigureFastifyRoutesChangeRequest,
  ConfigurePackagePortsChangeRequest, ConfigurePortsAndAdaptersChangeRequest, ControlCoverage,
  ControlExecutor, ControlStatus, DecisionArchitectureInput, DecisionArchitectureReferenceNode,
  DecisionReferenceArchitecture, ExecutionEvidence, ExplicitArchitecture, ExplicitArchitectureFeature,
  ExplicitArchitectureIssue, ExplicitArchitectureOptions, ExternalPackageContract,
  FastifyArchitectureConfig, FastifyRuntimeOptions, HttpRuntimeOptionDefinition, HttpRuntimeOptionId,
  HttpRuntimeOptionPreview, HttpRuntimeOptionsDefinition, ImportBoundaryCatalog, ImportBoundaryEndpoint,
  ImportBoundaryPolicy, LibraryIntegrationCatalog, LibraryIntegrationDefinition,
  LibraryIntegrationPackage, NormalizedArchitecture, NormalizedDecisionArchitecture,
  OwnerArchitectureChoice, OwnerArchitectureChoiceProjection, OwnerHttpRuntimeOptionDefinition,
  OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionsDefinition, PackageArchitectureOptions,
  PackageCapability, PackageContract, PackageTestingOptions, PolicyEffectApplicability,
  PolicyEffectCatalog, PolicyEffectComparison, PolicyEffectComparisonEntry, PolicyEffectContext,
  PolicyEffectContextInput, PolicyEffectDecisionMetadata, PolicyEffectDefinition,
  PolicyEffectEvaluation, PolicyEffectInput, PolicyEffectInstance, PolicyEffectKind,
  PolicyEffectLocation, PolicyEffectMetadata, PolicyEffectPermission, PolicyEffectPresence,
  PolicyEffectProjectionSupport, PolicyEffectPurpose, PolicyEffectSelector, PolicyModelBoundary,
  PortAdapterBinding, PortAdapterGraph, PortAdapterLocation, PortAdapterRelation, PortAdapterSymbol,
  ReferenceArchitecture, ReferenceArchitectureOptions, ReferenceArchitecturePaths,
  RepositoryApplication, RepositoryBusinessUnit, RepositoryDesign, RepositoryDesignV3, RepositoryLocation, RepositoryModel,
  RepositoryModelConfig, RepositoryModelInspection, RepositoryModelIssue, RepositoryModelReference,
  RepositoryOwner, RepositoryPackage, RepositoryScope, RepositoryServerArchitectureReference,
  RepositorySystemConfig, RepositoryWorkspace, ResolvedClientApplication, ResolvedLibraryIntegration,
  ResolvedPolicyEffect, ResolvedRepositoryApplication, RuleArchitectureMetadata, SeedDesign,
  SeedDesignOptions, SeedPaths, SeedPresetMetadata, SeedProject, SeedProjectEntry, SeedRuntime,
  SeedRuntimeAdapter, SeedSelection, SemanticIdentity, ServerArchitectureConfig,
  ServerArchitectureEffect, ServerArchitectureOptions, ServerInspectionNode, ServerJobSchedule,
  ServerRuntimeBootstrap, ServerRuntimeEntry, ServerRuntimeHandler, ServerScheduleConfig,
  ServerTestingConfig, ServerWorkersConfig, TestingBudget, TestingCapability, TestingCommand, TestingCoverage, TestingExecutionPolicy,
  TestingDeviation, TestingFileFacts, TestingFinding, TestingLevel, TestingOwnerDeclaration,
  TestingOwnerReference, TestingParticipant, TestingQuarantine, TestingRequirement, TestingRunner,
  TestingScenarioTarget, TestingSourceRootFact, TestingSuiteDeclaration, TestingSuiteV3Declaration, TestingSystemDeclaration,
  TestingSystemGate, TestingSystemIssue, TestingSystemModel, TestingSystemV3Declaration, TestingVariant, VitestPolicy, TestingRuleControl, TestingRuleControls,
} from "#src/features/architecture/index.js";
export type { PortableArchitecture, PortableScope, PortableArchitectureOptions, PortableArchitectureOption } from "#src/features/architecture/index.js";
export type { TestEvidenceTrustStatus, TestEvidenceFingerprint, TestEvidenceAttempt, TestEvidenceCase, TestExecutionEvidence, VitestExecutionProfileEvidence, TestExecutionEvaluation, TestCoverageSource, TestCoverageReport, TestCoverageEvaluation } from "#src/features/testing/index.js";
export type {
  ArchitectureContractComparison, ArchitectureDecisionCandidate, ArchitectureDecisionPreview,
  DecisionConfigurationChange, DecisionPreviewConflict, DecisionPreviewInput,
} from "#src/features/changes/preview.js";
export type { RuleApplication, RuleApplicationModel, RuleApplicationComparison } from "#src/features/rules/index.js";
export type {
  ArchitectureExploration, ExplorationRequest, SystemSeedOptions, SystemSeedModule,
  SystemSeedModules, SystemSeedDesign, AddPackageChangeRequest, ArchitectureExplanationNode,
  ArchitectureChoiceRelationship, ArchitectureChoiceExplanation, ArchitectureChoiceRequest,
} from "#src/features/architecture/index.js";
export type {
  OwnerHttpRuntimeOptionPreview,
} from "#src/features/architecture/inspection.js";
export type {
  ServerSeedOptions, ServerSeedDesign, RepositorySeedProject,
} from "#src/features/seed/index.js";
export type {
  ReviewEvidenceStatus, AnalysisReviewFingerprintComparison, AnalysisReviewGraphs,
  AnalysisReviewProjection, RepositoryDesignComparison, RepositoryDesignGraphs,
} from "#src/features/inspection/index.js";
export type {
  AnalysisReportChanges, AnalysisReportComparison,
} from "#src/features/analysis/comparison.js";
export type { UiPolicyScope, UiStyleIntegrity, UiDomContractDefinition, UiDomContracts, UiPresentationPolicy, UiHostPreferences, UiPresentationDecisions } from "#src/features/architecture/index.js";
export { getUiPresentationDecisionOptions } from "#src/features/architecture/index.js";
export type { UiDecisionValue, UiDecisionSelections, UiArchitectureFeatureInput, UiArchitectureInput, UiExplicitArchitecture, UiPortableArchitecture } from "#src/features/architecture/index.js";
export type { UiNormalizedArchitecture, UiReferenceArchitecture } from "#src/features/architecture/index.js";
export type { UiPackagePolicy } from "#src/features/architecture/index.js";

export { authoredRepositoryConfigV4Schema, isArchitectureDefaultsConfig, expandArchitectureDefaults } from "#src/features/architecture/index.js";
export type { AuthoredRepositoryConfigV4, ArchitectureDefaultsResolution, ArchitectureDefaultsOwner, ResolvedArchitectureChoice, ArchitectureChoiceOrigin } from "#src/features/architecture/index.js";
export { editRepositoryArchitectureChoice } from "#src/features/architecture/index.js";
export type { ArchitectureChoiceEdit, ArchitectureChoiceEditResult, ArchitectureChoiceRecipient, ArchitectureChoiceTarget } from "#src/features/architecture/index.js";
export { prepareArchitectureDefaults } from "#src/features/architecture/index.js";
export type { ArchitectureDefaultsTransfer } from "#src/features/architecture/index.js";
export { updateArchitectureDefaultsConfiguration } from "#src/features/architecture/index.js";
export { resolveConfigurationChoices } from "#src/features/architecture/inspection.js";
export type { ConfigurationChoiceQuery, ConfigurationResolution } from "#src/features/architecture/inspection.js";
