export {
  applicationCatalog, normalizeApplications, resolveApplicationPaths, resolveClientApplication,
} from "#src/features/architecture/domain/applications.js";
export { isBackendPolicyEffect } from "#src/features/architecture/domain/backend-policy-contract.js";
export { profileBoundaryElements } from "#src/features/architecture/domain/boundaries.js";
export {
  choiceLocation, decisionExplanationNode, explainArchitectureChoice, isArchitectureDecisionVisible,
} from "#src/features/architecture/domain/choice-explanation.js";
export { getChoiceGuide } from "#src/features/architecture/domain/choice-guide.js";
export {
  clientTestingCatalog, normalizeClientTesting, normalizePackageTesting, resolveClientTesting,
  resolvePackageTesting,
} from "#src/features/architecture/domain/client-testing.js";
export {
  corePresentationDependencyPatterns, domainInfrastructureDependencyPatterns, evaluateCorePolicyEffect,
  evaluatePackageCoreBoundary, getCorePolicyEffectTargetRootIds, legacyPresentationDependencyPatterns,
  packageCoreBoundaryRuleIds,
} from "#src/features/architecture/domain/core-boundary-contract.js";
export {
  compareConfigurationChanges, decisionPreviewFingerprint, reconcileArchitectureDecision,
} from "#src/features/architecture/domain/decision-preview.js";
export { architectureDecisionCatalog, resolveArchitectureSelections } from "#src/features/architecture/domain/decisions.js";
export { uiPresentationPolicyEffects } from "#src/features/architecture/domain/ui-presentation-policy-effects.js";
export { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
export { materializeArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
export { evaluateExplicitPortDependencyEffect } from "#src/features/architecture/domain/explicit-port-contract.js";
export { evaluateExtensionEvidence } from "#src/features/architecture/domain/extension-evidence.js";
export { changeExploration, compareExplorations, exploreArchitecture } from "#src/features/architecture/domain/exploration.js";
export {
  evaluateFastifyArchitecture, fastifyRuleIds, isEmptyResponseSchema, joinFastifyUrl, pathParameterKind,
} from "#src/features/architecture/domain/fastify-contract.js";
export { evaluateFeatureImportPolicy } from "#src/features/architecture/domain/feature-import-policy.js";
export { evaluatePortableDomainBoundary } from "#src/features/architecture/domain/portable-domain-boundary.js";
export type { PortableDomainBoundary } from "#src/features/architecture/domain/portable-domain-boundary.types.js";
export { DEFAULT_PUBLIC_ENTRYPOINTS, featurePublicEntryPaths } from "#src/features/architecture/domain/feature-public-entrypoints.js";
export {
  generatedBrowserPackageContracts, generatedServerPackageContracts,
} from "#src/features/architecture/domain/generated-external-packages.js";
export {
  getDisabledHttpRuntimeOptions, getHttpRuntimeOptionsDefinition, previewHttpRuntimeOptions,
  validateHttpRuntimeOptions,
} from "#src/features/architecture/domain/http-runtime-options.js";
export type { HttpRuntimeOptionDefinition, HttpRuntimeOptionId, HttpRuntimeOptionPreview, HttpRuntimeOptionsDefinition } from "#src/features/architecture/domain/http-runtime-options.types.js";
export {
  importBoundaryPolicyCatalog, validateImportBoundaryCatalog,
} from "#src/features/architecture/domain/import-boundary-policies.js";
export { getArchitectureImportProjection } from "#src/features/architecture/domain/import-projection.js";
export { resolveInjectedOperationExamplePaths } from "#src/features/architecture/domain/injected-operation-example.js";
export { configureInventoryReservationExample } from "#src/features/architecture/domain/inventory-reservation-system.js";
export { collectLibraryIntegrationDependencies, collectPortableDependencies, evaluateLibraryImport, libraryIntegrationCatalog, resolveLibraryIntegrationNode, resolveLibraryIntegrations, resolvePortableIntegrations } from "#src/features/architecture/domain/library-integrations.js";
export type { IntegrationSelection } from "#src/features/architecture/domain/library-integrations.types.js";
export type {
  AddFeatureApplicationScope, ApplicationChangeScope, ArchitectureBoundaryShape,
  ArchitectureChangeComparison, ArchitectureChangeObservation, ArchitectureChangeRequest,
  ArchitectureChangeScope, ArchitectureContractChangeRequest, ArchitectureContractTransition,
  ArchitecturePortTransitionPreview, ArchitectureTransitionLocation, ArchitectureValueChange,
  ConfigureFastifyRoutesChangeRequest, ConfigurePackagePortsChangeRequest,
  ConfigurePortsAndAdaptersChangeRequest,
} from "#src/features/architecture/domain/architecture-change.types.js";
export type {
  ArchitectureImportContext, ArchitectureImportExplicitPortPolicy, ArchitectureImportModel,
  ArchitectureImportPortAdapterPolicy, ArchitectureImportProjection, ArchitectureImportStatus,
  ArchitectureImportTarget, ImportBoundaryCatalog, ImportBoundaryEndpoint, ImportBoundaryPolicy,
  PortAdapterBinding, PortAdapterContract, PortAdapterGraph, PortAdapterLocation, PortAdapterRelation, PortAdapterSymbol, PortAdapterUse,
} from "#src/features/architecture/domain/import-boundaries.types.js";
export type {
  ApplicationDeclaration, Applications, ArchitectureBlueprintDefinition, ArchitectureChoiceOption,
  ArchitectureConfigurationCategory, ArchitectureContentKind, ArchitectureControlExplanation,
  ArchitectureCoverage, ArchitectureDecisionCatalog, ArchitectureDecisionDefinition,
  ArchitectureDecisionOption, ArchitectureDecisionRecord, ArchitectureExtensionDefinition,
  ArchitectureExtensionRecord, ArchitectureFeatureSelections, ArchitectureFileRequirement,
  ArchitectureFlow, ArchitectureFlowDefinition, ArchitectureInput, ArchitectureJsonSchema,
  ArchitectureLayer, ArchitectureLayerPaths, ArchitectureModuleDefinition, ArchitectureModuleRecord,
  ArchitectureNodeContribution, ArchitectureNodeInspection, ArchitectureNodeKind,
  ArchitectureNodePresence, ArchitectureOptionReason, ArchitectureOptions, ArchitectureOrigin,
  ArchitecturePathResolution, ArchitecturePolicyBinding, ArchitecturePolicyCheckDefinition,
  ArchitecturePolicyDefinition, ArchitecturePolicyInspection, ArchitecturePolicyModel,
  ArchitecturePolicyProjection, ArchitecturePresetDefinition, ArchitecturePresetRecord,
  ArchitecturePresetSelection, ArchitectureRecordScope, ArchitectureRecordSource,
  ArchitectureReferenceNode, ArchitectureRequirement, ArchitectureScope, ArchitectureSeedSelection,
  ArchitectureSelections, ArchitectureStatePolicy, ClientTestingOptions, ClientTestingPlan,
  ControlCoverage, ControlExecutor, ControlStatus, DecisionArchitectureInput,
  DecisionArchitectureReferenceNode, DecisionReferenceArchitecture, ExecutionEvidence,
  ExplicitArchitecture, ExplicitArchitectureFeature, ExplicitArchitectureIssue,
  ExplicitArchitectureOptions, LibraryIntegrationCatalog, LibraryIntegrationDefinition,
  LibraryIntegrationPackage, NormalizedArchitecture, NormalizedDecisionArchitecture,
  PackageTestingOptions, PolicyEffectApplicability, PolicyEffectCatalog, PolicyEffectComparison,
  PolicyEffectComparisonEntry, PolicyEffectContext, PolicyEffectContextInput,
  PolicyEffectDecisionMetadata, PolicyEffectDefinition, PolicyEffectEvaluation, PolicyEffectInput,
  PolicyEffectInstance, PolicyEffectKind, PolicyEffectLocation, PolicyEffectMetadata,
  PolicyEffectPermission, PolicyEffectPresence, PolicyEffectProjectionSupport, PolicyEffectPurpose,
  PolicyEffectSelector, PolicyModelBoundary, ReferenceArchitecture, ReferenceArchitectureOptions,
  ReferenceArchitecturePaths, ResolvedClientApplication, ResolvedLibraryIntegration,
  ResolvedPolicyEffect, RuleArchitectureMetadata, SemanticIdentity,
} from "#src/features/architecture/domain/model.types.js";
export type {
  ArchitectureSeedEntry, ArchitectureSeedPlan, SeedDesign, SeedDesignOptions, SeedPaths,
  SeedPresetMetadata, SeedProject, SeedProjectEntry, SeedRuntime, SeedRuntimeAdapter, SeedSelection,
} from "#src/features/architecture/domain/seed-model.types.js";
export { getNodeInspection, resolveArchitecturePath } from "#src/features/architecture/domain/node-inspection.js";
export { operationTargets } from "#src/features/architecture/domain/operation-contracts/applications.js";
export { evaluateYamlAnchors } from "#src/features/architecture/domain/operation-contracts/yaml.js";
export {
  authorOwnerArchitecture, authorRepositoryConfiguration, authoredConfigurationPath,
  hasAuthoredArchitecture,
  projectOwnerArchitecture, projectPackageArchitecture, projectRepositoryArchitecture,
} from "#src/features/architecture/domain/owner-architecture-config.js";
export type { AuthoredClientArchitecture, AuthoredHttpArchitecture, AuthoredPackageArchitecture, AuthoredRepositoryConfig, AuthoredServerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.types.js";
export { packageLayerDefaults, renderPackageBlueprint } from "#src/features/architecture/domain/package-blueprints.js";
export { packageBoundaryRuleIds, packageFeatureRuleIds, packageFeatureRulePaths } from "#src/features/architecture/domain/package-feature-boundaries.js";
export { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
export {
  isPackageFeatureName, layerPathForValidation, matchPackageLayer, packageFeatureAt, packageFeatureEntries, packageFeatureIssue, packageFeaturePolicy, packageFeatureRoot, packageLayersOverlap, packagePortsEnabled,
} from "#src/features/architecture/domain/package-layers.js";
export {
  declaredPackagePorts, evaluatePackagePortFacts, packagePortEntrypoints, packagePortReference,
  packagePortReferences,
} from "#src/features/architecture/domain/package-ports.js";
export {
  evaluatePolicyEffect, getPolicyEffectContext, getPolicyEffectProjection,
} from "#src/features/architecture/domain/policy-contract.js";
export { validatePolicyEffectInstances } from "#src/features/architecture/domain/policy-effect-definitions.js";
export { resolvePolicyEffectMetadata } from "#src/features/architecture/domain/policy-effect-metadata.js";
export { assertPolicyModel } from "#src/features/architecture/domain/policy-model.js";
export {
  compositionEntriesAt, describePortAdapterBindingFinding, evaluatePortAdapterBindings,
} from "#src/features/architecture/domain/port-adapter-bindings.js";
export {
  evaluatePortAdapterOperationContracts, portAdapterOperationBoundaries,
} from "#src/features/architecture/domain/port-adapter-operation-contracts.js";
export { evaluatePortRealization } from "#src/features/architecture/domain/port-realization.js";
export type { LegacyPortBindingEntry, PortRealizationOwner, PortRealizationResult } from "#src/features/architecture/domain/port-realization.types.js";
export { createPortAdapterGraph, getDeclaredPortAdapterRelations } from "#src/features/architecture/domain/port-adapter-relations.js";
export { providerCompatibilityIssue } from "#src/features/architecture/domain/provider-compatibility.js";
export { resolveQueryExamplePaths } from "#src/features/architecture/domain/query-example.js";
export { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
export { packageFeaturesSchema } from "#src/features/architecture/domain/repository-config-schema.js";
export {
  materializeRepositoryConfig, materializeRepositoryTooling, projectRepositoryTooling,
} from "#src/features/architecture/domain/repository-configuration.js";
export { createRepositoryDesign, isRepositoryDesign, readRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
export {
  readRepositoryConfiguration, repositoryModelCatalog, resolveRepositoryModel, resolveRepositoryOwner,
  validateRepositoryModelConfig,
} from "#src/features/architecture/domain/repository-model.js";
export type { ExternalPackageContract, FastifyArchitectureConfig, FastifyRuntimeOptions, OwnerArchitectureChoice, OwnerArchitectureChoiceProjection, OwnerHttpRuntimeOptionDefinition, OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionsDefinition, PackageArchitectureOptions, PackageCapability, PackageContract, RepositoryApplication, RepositoryBusinessUnit, RepositoryDesign, RepositoryDesignV3, RepositoryLocation, RepositoryModel, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelIssue, RepositoryModelReference, RepositoryOwner, RepositoryPackage, RepositoryScope, RepositoryServerArchitectureReference, RepositorySystemConfig, RepositoryWorkspace, ResolvedRepositoryApplication, ServerArchitectureConfig, ServerArchitectureEffect, ServerArchitectureOptions, ServerInspectionNode, ServerJobSchedule, ServerRuntimeBootstrap, ServerRuntimeEntry, ServerRuntimeHandler, ServerScheduleConfig, ServerTestingConfig, ServerWorkersConfig } from "#src/features/architecture/domain/repository-model.types.js";
export { featureName, mapping, normalizeScaffolding, normalizeSeedSelection } from "#src/features/architecture/domain/scaffolding.js";
export { normalizeSeedRuntime } from "#src/features/architecture/domain/seed-runtime.js";
export {
  getSeedExampleAvailability, getSeedExclusionReason, getSeedGenerationRequirements,
  selectActiveSeedSelection,
} from "#src/features/architecture/domain/seed-selection.js";
export {
  createServerArchitecture, resolveServerLocation, serverArchitectureSchema, serverModuleBoundaryPaths,
  serverPathInside, serverPortBoundaryContexts, validateServerArchitecture,
} from "#src/features/architecture/domain/server-architecture.js";
export {
  evaluateServerArchitecture, serverRuleApplications, serverRuleIds,
} from "#src/features/architecture/domain/server-boundary-contract.js";
export { projectServerDirectories } from "#src/features/architecture/domain/server-directory-projection.js";
export { createServerHttp, createServerSchedule, createServerWorkers } from "#src/features/architecture/domain/server-runtime-config.js";
export { evaluateServerRuntime, serverRuntimeRuleIds } from "#src/features/architecture/domain/server-runtime-contract.js";
export {
  createServerSeedDesign, normalizeServerSeedDesign, projectServerSeedDesign,
  validateServerSeedRuntimePaths,
} from "#src/features/architecture/domain/server-seed.js";
export { evaluateServerStorage, serverStorageRuleIds } from "#src/features/architecture/domain/server-storage-contract.js";
export {
  globalStateDependencyConflicts, stateApiDefinitions, stateEngineApiConflicts, stateRuntimeConflicts, workflowBindingConflict,
} from "#src/features/architecture/domain/state-engine-contract.js";
export {
  evaluateStateDependency, evaluateStateSelector, evaluateStateSelectorUse, evaluateDirectStateSelectorUse, evaluateStateSubscription,
  evaluateStateWrite,
} from "#src/features/architecture/domain/state-policy-contract.js";
export {
  STYLE_BOUNDARY_RULE_IDS, STYLE_RULE_IDS, createStylePolicyModel, evaluateStyleFile,
  evaluateStyleImports,
} from "#src/features/architecture/domain/style-policy.js";
export { evaluateSystemContracts } from "#src/features/architecture/domain/system-contract-evaluator.js";
export { repositorySystemInputPaths } from "#src/features/architecture/domain/system-model.js";
export { normalizeSystemSeedDesign, projectSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
export {
  TESTING_SYSTEM_RULE_IDS, TestingSystemError, evaluateTestingFacts, evaluateTestingSourceRoots,
  createVitestPolicy, evaluateTestingSystemFile, getTestingCapabilities, getTestingSystemProjection, inspectTestFile, managedVitestSuiteIds, matchesTestingSuiteFile,
  proposeTestingSystem, proposeTestingSystemV2, resolveTestingExecutionPolicyRuleIds, resolveTestingFileOwner, resolveTestingSystem, resolveVitestPolicy, testingExecutionPolicyRuleIds, testingSystemCatalog,
  validateTestingSystemConfig, vitestExecutionPolicyRuleIds, vitestPolicyRuleIds, vitestPolicyTestContextRuleIds,
} from "#src/features/architecture/domain/testing-system.js";
export { testingSystemConfigSchema } from "#src/features/architecture/domain/testing-system-schema.js";
export type { TestingBudget, TestingCapability, TestingCommand, TestingCoverage, TestingDeviation, TestingExecutionPolicy, TestingFileFacts, TestingFinding, TestingLevel, TestingOwnerDeclaration, TestingOwnerReference, TestingParticipant, TestingQuarantine, TestingRequirement, TestingRuleControl, TestingRuleControls, TestingRunner, TestingScenarioTarget, TestingSourceRootFact, TestingSuiteDeclaration, TestingSuiteV3Declaration, TestingSystemDeclaration, TestingSystemGate, TestingSystemIssue, TestingSystemModel, TestingSystemV3Declaration, TestingVariant, VitestPolicy } from "#src/features/architecture/domain/testing-system.types.js";
export { proposeTestingSystemMigration } from "#src/features/architecture/domain/testing-system-migration.js";
export type { TestingSystemMigrationChange, TestingSystemMigrationChoice, TestingSystemMigrationProposal } from "#src/features/architecture/domain/testing-system-migration.types.js";
export { typeDeclarationPackageName } from "#src/features/architecture/domain/type-declaration-package.js";
export {
  classifyUiModelFile, formatterMapperDependencyForbidden, isPresentationModel,
  modelRuntimeDependencyForbidden,
} from "#src/features/architecture/domain/ui-model-contract.js";
export { evaluateUiPolicyEffect } from "#src/features/architecture/domain/ui-policy-contract.js";
export { extensionRequirements, validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";
export { evaluateWorkspaceGraphResult } from "#src/features/architecture/domain/workspace-graph.js";
export {
  publicGetChoiceOptionGuide, publicGetRoleGuide,
  publicRepositoryModelConfigSchema,
  publicArchitectureConfigSchemas,
  publicIsRepositoryDesign,
  publicCreateServerArchitecture,
  publicCreateSystemSeedDesign,
  publicPackageArchitecturePaths,
  publicPackageLayerDefaults,
  publicRenderPackageBlueprint,
  publicGetDeclaredPortAdapterRelations,
  publicMaterializeArchitecture,
  publicValidateExplicitArchitecture,
  publicGetArchitectureOptions,
  publicGetArchitecturePolicyProjection,
  publicGetArchitecturePolicyInspection,
  publicExplainArchitectureControl,
  publicValidateImportBoundaryCatalog,
  publicEvaluateImportBoundaryPolicies,
  publicResolveArchitectureImportModel,
  publicNormalizeSeedSelection,
  publicNormalizeScaffolding,
  publicCreateReferenceArchitecture,
  publicNormalizeArchitecture,
  publicSetArchitectureExtension,
  publicValidateArchitectureCatalog,
  publicValidatePolicyEffectDefinitions,
  publicArchitectureConfigSchema,
  repositoryConfigSchema,
  publicApplicationCatalog,
  publicApplicationsConfigSchema,
  publicNormalizeApplications,
  publicResolveClientApplication,
  publicResolveApplicationPaths,
  publicClientTestingCatalog,
  publicRepositoryConfigurationCatalog,
  publicMaterializeRepositoryConfig,
  publicNormalizeClientTesting,
  publicResolveClientTesting,
  publicNormalizePackageTesting,
  publicResolvePackageTesting,
  publicValidateLibraryIntegrationCatalog,
  publicResolveLibraryIntegrations,
  publicCollectLibraryIntegrationDependencies,
  publicGetSeedExampleAvailability,
  publicGetSeedExclusionReason,
  publicGetNodeInspection,
  publicResolveArchitecturePath,
  publicExtensionRelationships,
} from "#src/features/architecture/domain/public-contract.js";
export type { SystemSeedOptions, SystemSeedModule, SystemSeedModules, AddPackageChangeRequest } from "#src/features/architecture/domain/public-contract.types.js";
export type { ArchitectureExploration, ExplorationRequest } from "#src/features/architecture/domain/exploration.types.js";
export type { ArchitectureExplanationNode, ArchitectureChoiceRelationship, ArchitectureChoiceExplanation, ArchitectureChoiceRequest } from "#src/features/architecture/domain/choice-explanation.types.js";
export type { SystemSeedDesign } from "#src/features/architecture/domain/system-seed.types.js";
export {
  createPortableArchitecture, portableArchitectureIssue, portableArchitectureSchema, portableScopeNodes, portableScopes, portableSeedDirectories, portableServerScopes,
} from "#src/features/architecture/domain/portable-architecture.js";
export type { PortableArchitecture, PortableScope } from "#src/features/architecture/domain/portable-architecture.types.js";
export { getPortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.js";
export type { PortableArchitectureOptions, PortableArchitectureOption } from "#src/features/architecture/domain/portable-options.types.js";
export { browserValueClosure } from "#src/features/architecture/domain/package-contract-graph.js";

export { evaluateStyleIntegrity } from "#src/features/architecture/domain/style-integrity-policy.js";
export type { StyleIntegrityContract, StyleIntegrityScope } from "#src/features/architecture/domain/style-integrity-policy.types.js";
export type { UiPolicyScope, UiStyleIntegrity, UiDomContractDefinition, UiDomContracts, UiPresentationPolicy, UiHostPreferences, UiPresentationDecisions } from "#src/features/architecture/domain/ui-presentation-policy.types.js";
export { getUiPresentationDecisionOptions } from "#src/features/architecture/domain/ui-presentation-policy.js";
export type { UiDecisionValue, UiDecisionSelections, UiArchitectureFeatureInput, UiArchitectureInput, UiExplicitArchitecture, UiPortableArchitecture } from "#src/features/architecture/domain/ui-presentation-policy.types.js";
export type { UiNormalizedArchitecture, UiReferenceArchitecture } from "#src/features/architecture/domain/ui-presentation-policy.types.js";
export type { UiPackagePolicy } from "#src/features/architecture/domain/ui-presentation-policy.types.js";

export { authoredRepositoryConfigSchema, ownerArchitectureSchemas } from "#src/features/architecture/domain/owner-architecture-schema.js";
export { hasArchitectureVersion, isArchitectureDefaultsConfig, expandArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults.js";
export type { ArchitectureAliasFact, ArchitectureChoiceEdit, ArchitectureChoiceEditResult, ArchitectureChoiceRecipient, ArchitectureChoiceTarget, ArchitectureDefaultsTransfer, AuthoredRepositoryConfigV4, ArchitectureDefaultsResolution, ArchitectureDefaultsOwner, ResolvedArchitectureChoice, ArchitectureChoiceOrigin } from "#src/features/architecture/domain/architecture-defaults.types.js";
export { authoredRepositoryConfigV4Schema, legacyArchitectureOwnerTemplateEntries, missingArchitectureProfileDefaults, normalizeArchitectureDefaultsLayout } from "#src/features/architecture/domain/architecture-defaults-schema.js";
export { evaluateArchitectureAliases, evaluateRepeatedArchitectureChoices } from "#src/features/architecture/domain/architecture-defaults-quality.js";

export { editRepositoryArchitectureChoice, updateArchitectureDefaultsConfiguration } from "#src/features/architecture/domain/architecture-defaults-edit.js";

export { assertArchitectureDefaultsEquivalent, prepareArchitectureDefaults } from "#src/features/architecture/domain/architecture-defaults-migration.js";
