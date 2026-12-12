export interface ArchitectureExploration {
  readonly featureName: string;
  readonly architecture: ArchitectureInput;
  readonly reference: DecisionReferenceArchitecture;
  readonly controls: readonly {
    id: string; scope: string; label: string; description: string; enabled: boolean; requires: readonly string[];
  }[];
  readonly choices: readonly {
    id: string; scope: string; label: string; description: string; group: string; value: string; current: string; requires: readonly string[];
    options: readonly { value: string; label: string; description: string; requirements: readonly string[]; dependents: readonly string[] }[];
  }[];
  readonly locations: readonly {
    node: ArchitectureReferenceNode; decisions: readonly string[]; reviews: readonly { id: string; label: string; description: string }[];
  }[];
}
export type ExplorationRequest = { kind: "extension"; id: string; value: boolean } | { kind: "decision"; id: string; value: string };
export function exploreArchitecture(input: {
  featureName: string; extensions?: Record<string, boolean>; decisions?: Record<string, string>;
}): ArchitectureExploration;
export function changeExploration(model: ArchitectureExploration, request: ExplorationRequest): ArchitectureExploration;
export function compareExplorations(before: ArchitectureExploration, after: ArchitectureExploration): {
  changes: { id: string; label: string; before: string; after: string }[]; added: string[]; removed: string[];
};
export function getChoiceGuide(id: string): string | undefined;
export function getChoiceOptionGuide(id: string, value: string): string | undefined;
export function getRepositoryRuleLocations(reference: RepositoryModelReference): ReadonlyMap<string, ReadonlySet<string>>;
export function getRoleGuide(role: string): { label: string; purpose: string; example: string; avoid: string };
export function getRuleInspection(code: string): {
  apiVersion: string;
  rule: RuleInspectionRule;
  configuration: {
    path: string;
    defaults: { enabled: boolean; severity: string; exceptions: readonly string[] };
    options: { supported: boolean; schema: { properties?: Record<string, {
      type?: string | readonly string[]; description?: string; default?: unknown; enum?: readonly unknown[]; "x-defaultFrom"?: string;
    }> } };
    inputs: readonly { path: string; description: string; role: string }[];
    examples: readonly { description: string; config: Record<string, unknown> }[];
    providerOptions: { exposed: boolean; reason: string };
    architecture: RuleArchitectureMapping;
    schema: Record<string, unknown>;
  };
};
export function getRuleGuide(): { code: string; category: string; categoryLabel: string; groupOrder: number; groupId: string; family: string; kind: "rule" | "project-validation"; summary: string; reason: string; fix: string; severity: string; group: string }[];

import type {
  ArchitectureRequirement,
  ArchitectureChoiceOption,
  SemanticIdentity,
  PortAdapterGraph,
  PolicyEffectCatalog,
  PolicyEffectInstance,
  PolicyEffectMetadata,
  ArchitecturePolicyModel,
  ArchitecturePolicyProjection,
  ArchitecturePolicyInspection,
  ArchitectureControlExplanation,
  PolicyEffectComparison,
  RuleArchitectureMetadata,
  ArchitectureNodeKind,
  ArchitectureContentKind,
  ArchitectureDecisionCatalog,
  ArchitecturePresetRecord,
  ArchitectureSelections,
  ArchitectureInput,
  ExplicitArchitecture,
  ExplicitArchitectureIssue,
  ExplicitArchitectureOptions,
  NormalizedArchitecture,
  ArchitectureDecisionRecord,
  ArchitectureReferenceNode,
  ArchitecturePolicyBinding,
  ArchitectureFlow,
  ArchitectureNodeInspection,
  ArchitectureOptions,
  ControlExecutor,
  ExecutionEvidence,
  ControlCoverage,
  ArchitecturePathResolution,
  DecisionReferenceArchitecture,
  ReferenceArchitecture,
  ImportBoundaryEndpoint,
  ImportBoundaryPolicy,
  ImportBoundaryCatalog,
  ArchitectureImportModel,
  ArchitectureImportProjection,
  ArchitectureSeedPlan,
  SeedSelection,
  SeedRuntime,
  SeedRuntimeAdapter,
  SeedDesign,
  SeedProject,
  SeedDesignOptions,
  SeedPresetMetadata,
  ArchitectureContractChangeRequest,
  ArchitectureChangeObservation,
  ArchitectureChangeComparison as ArchitectureChangeModelComparison,
  ReferenceArchitecturePaths,
  ReferenceArchitectureOptions,
  ArchitectureJsonSchema,
  ClientTestingOptions,
  Applications,
  ResolvedClientApplication,
  ClientTestingPlan,
  PackageTestingOptions,
  LibraryIntegrationCatalog,
  ResolvedLibraryIntegration,
} from "#src/features/architecture/domain/model.js";
import type { AuthoredClientArchitecture, AuthoredRepositoryConfig, AuthoredServerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, OwnerHttpRuntimeOptionDefinition, OwnerHttpRuntimeOptionId, PackageCapability, PackageContract, RepositoryModel, RepositoryLocation, RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection, RepositoryDesign, RepositoryModelIssue, RepositoryOwner, RepositoryPackage, ServerArchitectureConfig, ServerScheduleConfig, ServerWorkersConfig } from "#src/features/architecture/domain/repository-model.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/domain/testing-system.js";
import type { ArchitectureContractComparison, DecisionPreviewInput, ArchitectureDecisionCandidate, ArchitectureDecisionPreview } from "#src/features/changes/composition/decision-preview.js";
import type { RuleArchitectureMapping, RuleInspectionRule } from "#src/features/rules/domain/registry/model.js";
import type { RuleApplicationComparison, RuleApplicationModel } from "#src/features/rules/domain/rule-applications.js";
export { testingSystemCatalog, testingSystemConfigSchema, resolveTestingSystem, validateTestingSystemConfig, resolveTestingFileOwner, proposeTestingSystem, inspectTestFile, getTestingCapabilities, evaluateTestingSystemFile, evaluateTestingSourceRoots, evaluateTestingFacts } from "#src/features/architecture/domain/testing-system.js";
export type { TestingOwnerReference, TestingLevel, TestingRunner, TestingCapability, TestingScenarioTarget, TestingOwnerDeclaration, TestingCommand, TestingParticipant, TestingVariant, TestingCoverage, TestingSuiteDeclaration, TestingSystemGate, TestingRequirement, TestingQuarantine, TestingDeviation } from "#src/features/architecture/domain/testing-system.js";
export type { TestingSystemDeclaration, TestingSystemModel, TestingFileFacts, TestingSourceRootFact, TestingFinding, TestingSystemIssue } from "#src/features/architecture/domain/testing-system.js";
export { evaluateTestExecution, evaluateTestDiscovery, evaluateTestCoverage, evaluateBehaviorRequirements, evaluateTestingGate, aggregateTestRuns, mergeTestCoverageReports } from "#src/features/testing/domain/test-evidence.js";
export type { TestEvidenceTrustStatus, TestEvidenceFingerprint, TestEvidenceAttempt, TestEvidenceCase, TestExecutionEvidence, TestExecutionEvaluation, TestCoverageSource, TestCoverageReport, TestCoverageEvaluation } from "#src/features/testing/domain/test-evidence.js";
export { TestingSystemError, TESTING_SYSTEM_RULE_IDS, getTestingSystemProjection } from "#src/features/architecture/domain/testing-system.js";
export type { RepositoryOwner, RepositoryScope, RepositoryWorkspace, RepositoryApplication, RepositoryPackage, PackageCapability, PackageContract, ExternalPackageContract, RepositoryBusinessUnit, ResolvedRepositoryApplication, RepositoryModel, RepositoryLocation, RepositoryModelConfig, RepositoryModelReference, RepositoryModelInspection, RepositoryDesign, RepositoryModelIssue, OwnerArchitectureChoice, OwnerArchitectureChoiceProjection, OwnerHttpRuntimeOptionDefinition, OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionsDefinition, ServerArchitectureConfig, RepositoryServerArchitectureReference, ServerArchitectureEffect, ServerArchitectureOptions, PackageArchitectureOptions, ServerInspectionNode } from "#src/features/architecture/domain/repository-model.js";
export const repositoryModelCatalog: { readonly version: 1; readonly profiles: Readonly<Record<string, { readonly version: 1; readonly label: string; readonly support: "architecture" | "contract-only"; readonly unitKind: "feature" | "module"; readonly directories: Readonly<Record<string, string>>; readonly roles: Readonly<Record<string, string>> }>> };
export const repositoryModelConfigSchema: Readonly<Record<string, unknown>>;
export const architectureConfigSchemas: Readonly<Record<"react-client" | "node-server" | "package", ArchitectureJsonSchema>>;
export const ownerArchitectureSchemas: Readonly<Record<"react-client" | "node-server" | "package", ArchitectureJsonSchema>>;
export const authoredRepositoryConfigSchema: ArchitectureJsonSchema;
export { authorOwnerArchitecture, authorRepositoryConfiguration, projectOwnerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
export type { AuthoredRepositoryConfig, AuthoredClientArchitecture, AuthoredServerArchitecture, AuthoredHttpArchitecture, AuthoredPackageArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
export function readRepositoryConfiguration(input: unknown): RepositoryModelConfig;
export function isRepositoryDesign(input: unknown): boolean;
export function serverModuleBoundaryPaths(architecture: ServerArchitectureConfig, id: string, modulePath: string): {
  ports: string; adapters: string;
  portsIn: string | null; portsOut: string | null; adaptersIn: string | null; adaptersOut: string | null;
};
export function createServerArchitecture(input?: { readonly units?: readonly string[]; readonly portsAndAdapters?: boolean; readonly modules?: ServerArchitectureConfig["modules"]; readonly entries?: Partial<ServerArchitectureConfig["entries"]> }): ServerArchitectureConfig;
export type { FastifyArchitectureConfig, FastifyRuntimeOptions, ServerScheduleConfig, ServerWorkersConfig, ServerRuntimeEntry, ServerRuntimeBootstrap, ServerRuntimeHandler, ServerJobSchedule, ServerTestingConfig, RepositorySystemConfig } from "#src/features/architecture/domain/repository-model.js";
export type { HttpRuntimeOptionId, HttpRuntimeOptionDefinition, HttpRuntimeOptionPreview, HttpRuntimeOptionsDefinition } from "#src/features/architecture/domain/http-runtime-options.js";
export { getHttpRuntimeOptionsDefinition, getDisabledHttpRuntimeOptions, previewHttpRuntimeOptions, validateHttpRuntimeOptions } from "#src/features/architecture/domain/http-runtime-options.js";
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
export function previewRepositoryHttpRuntimeOptions(config: RepositoryModelConfig | AuthoredRepositoryConfig, applicationId: string, proposed: unknown): OwnerHttpRuntimeOptionPreview;
export function createServerHttp(architecture: ServerArchitectureConfig, options?: FastifyRuntimeOptions): FastifyArchitectureConfig;
export function createServerSchedule(architecture: ServerArchitectureConfig): ServerScheduleConfig;
export function createServerWorkers(architecture: ServerArchitectureConfig): ServerWorkersConfig;
export interface ServerSeedOptions {
  readonly modules?: ServerArchitectureConfig["modules"];
  readonly exposeHeadRoutes?: boolean;
  readonly applicationId?: string; readonly root?: string; readonly units?: readonly string[];
  readonly starters?: boolean; readonly example?: boolean; readonly registration?: "explicit" | "autoload";
  readonly http?: boolean; readonly schedule?: boolean; readonly workers?: boolean;
  readonly httpOptions?: NonNullable<ServerArchitectureConfig["fastify"]>["options"];
}
export interface ServerSeedDesign {
  readonly applicationId: string;
  readonly root: string;
  readonly starters: boolean;
  readonly example: boolean;
  readonly exposeHeadRoutes: boolean;
  readonly architecture: AuthoredServerArchitecture;
  readonly apiVersion: "monoatlas.server-seed-design/v2";
}
export function createServerSeedDesign(input?: ServerSeedOptions | ServerSeedDesign |
  (Pick<ServerSeedDesign, "architecture"> & Partial<Pick<ServerSeedDesign, "applicationId" | "root" | "starters" | "example" | "exposeHeadRoutes">>)): ServerSeedDesign;
export interface SystemSeedOptions {
  readonly modules?: Readonly<Record<string, SystemSeedModule>>;
  readonly applications?: {
    readonly api?: { readonly architecture?: { readonly fastify?: { readonly options?: FastifyRuntimeOptions };
      readonly logging?: { readonly requests: boolean; readonly redact: readonly string[] } } };
    readonly client?: { readonly transport?: { readonly api?: string; readonly mode?: "proxy" | "cors" } };
  };
  readonly exposeHeadRoutes?: boolean;
}
export type SystemSeedModule = ServerArchitectureConfig["modules"][string];
export type SystemSeedModules = Readonly<Record<string, SystemSeedModule> & {
  readonly notes: SystemSeedModule & { readonly storage: "memory" | "postgres" };
}>;
export interface SystemSeedDesign {
  readonly applications: {
    readonly api: { readonly architecture: AuthoredServerArchitecture };
    readonly client: { readonly architecture: AuthoredClientArchitecture };
  };
  readonly exposeHeadRoutes: boolean;
  readonly apiVersion: "monoatlas.system-seed-design/v3";
}
export function createSystemSeedDesign(input?: SystemSeedOptions | SystemSeedDesign |
  (Pick<SystemSeedDesign, "applications"> & Partial<Pick<SystemSeedDesign, "exposeHeadRoutes">>)): SystemSeedDesign;
export function createSystemSeedProject(input: SystemSeedDesign): {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: SystemSeedDesign;
  readonly architecture: { readonly profile: "full-system"; readonly version: 1 };
  readonly config: AuthoredRepositoryConfig;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string; readonly content?: string; readonly contentFingerprint?: string; readonly technical: true; readonly reason: { readonly code: string; readonly message: string } }[];
  readonly fingerprint: string;
};
export function createSystemIntegrationPlan(before: SystemSeedDesign, after: SystemSeedDesign): {
  readonly apiVersion: "monoatlas.system-integration-plan/v1";
  readonly beforeFingerprint: string; readonly afterFingerprint: string;
  readonly status: "requires-work" | "unchanged";
  readonly operations: readonly { readonly kind: "create" | "update" | "delete"; readonly path: string; readonly beforeFingerprint: string | null; readonly afterFingerprint: string | null; readonly content?: string }[];
  readonly tasks: readonly string[]; readonly execution: "not-run"; readonly limitations: readonly string[];
};
export const systemIntegrationCatalog: Readonly<Record<string, unknown>>;
export function createServerSeedProject(input: ServerSeedDesign, declaredRuntime?: {
  readonly fastify?: ServerArchitectureConfig["fastify"] | null;
  readonly schedule?: ServerArchitectureConfig["schedule"] | null;
  readonly workers?: ServerArchitectureConfig["workers"] | null;
  readonly logging?: ServerArchitectureConfig["logging"];
}): {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: ServerSeedDesign;
  readonly architecture: ServerArchitectureConfig; readonly fingerprint: string;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string;
    readonly content?: string; readonly contentKind: ArchitectureContentKind;
    readonly technical: boolean; readonly reason: { readonly code: string; readonly message: string } }[];
};
export function validateRepositoryModelConfig(config: unknown): readonly RepositoryModelIssue[];
export function createGeneratedTestingSuite(input: {
  readonly id: string;
  readonly owner: TestingSystemDeclaration["suites"][number]["owner"];
  readonly kind: TestingSystemDeclaration["suites"][number]["kind"];
  readonly runner: TestingSystemDeclaration["suites"][number]["runner"];
  readonly runnerVersion: string;
  readonly cwd: string;
  readonly files: readonly string[];
  readonly environment: TestingSystemDeclaration["suites"][number]["environment"];
  readonly config?: string | null;
  readonly sourceRoots?: readonly string[];
  readonly prerequisites?: readonly { readonly argv: readonly string[]; readonly cwd: string; readonly timeoutMs: number }[];
  readonly environmentVariables?: TestingSystemDeclaration["suites"][number]["environmentVariables"];
  readonly coverage?: boolean;
}): TestingSystemDeclaration["suites"][number];
export function resolveRepositoryModel(config: unknown): RepositoryModel;
export function resolveRepositoryOwner(model: RepositoryModel, path: string): RepositoryLocation;
export function getRepositoryModelReference(config: unknown, options?: { readonly ownerConfigurationVersion?: 2 }): RepositoryModelReference;
export function getRepositoryDesignCoverage(config: RepositoryModelConfig, inspection: RepositoryModelInspection, rules?: readonly string[], reviews?: ArchitectureNodeInspection["reviews"]): ControlCoverage;
export function inspectRepositoryModelPath(config: unknown, path: string, observation?: { readonly directories?: readonly string[] | null; readonly ownerConfigurationVersion?: 2 }): RepositoryModelInspection;
export function inspectRepositoryModelReference(reference: RepositoryModelReference, path: string, observation?: { readonly directories?: readonly string[] | null }): RepositoryModelInspection;
export interface AddPackageChangeRequest {
  readonly kind: "add-package";
  readonly policy?: Partial<RepositoryPackage["policy"]>;
  readonly packageId: string;
  readonly workspaceId: string;
  readonly name: string;
  readonly root: string;
  readonly blueprint: PackageContract["kind"];
  readonly distribution: "source" | "publishable";
  readonly examples: boolean;
  readonly consumers: readonly string[];
}
export function packageArchitecturePaths(policy: RepositoryPackage["policy"]): readonly {
  readonly feature?: string; readonly role: string; readonly path: string;
}[];
export function packageLayerDefaults(featureFirst?: boolean): RepositoryPackage["policy"]["layers"];
export function renderPackageBlueprint(input: Pick<AddPackageChangeRequest, "name" | "blueprint" | "distribution" | "examples" | "policy">): {
  readonly capabilities: readonly PackageCapability[];
  readonly contract: PackageContract;
  readonly policy: RepositoryPackage["policy"];
  readonly files: readonly { readonly path: string; readonly contents: string; readonly contentKind: ArchitectureContentKind }[];
};
export function createRepositoryDesign(config: unknown): RepositoryDesign;
export function readRepositoryDesign(design: unknown): RepositoryModelConfig;
export interface RepositorySeedProject {
  readonly apiVersion: "monoatlas.seed-project/v1";
  readonly design: RepositoryDesign;
  readonly config: AuthoredRepositoryConfig;
  readonly architecture: { readonly profile: "repository-model" } | { readonly profile: "full-system" };
  readonly entries: readonly {
    readonly kind: "file" | "directory"; readonly path: string; readonly content?: string;
    readonly contentFingerprint?: string; readonly technical?: boolean;
    readonly contentKind?: ArchitectureContentKind; readonly exampleSet?: string;
    readonly repositoryOwners?: readonly { readonly kind: "application" | "server" | "package"; readonly id: string; readonly workspaceId: string }[];
    readonly reason: { readonly code: string; readonly message: string };
  }[];
  readonly fingerprint: string;
}
export function createRepositorySeedProject(design: RepositoryDesign): RepositorySeedProject;
export type { PortAdapterBinding, PortAdapterGraph, PortAdapterSymbol, PortAdapterRelation, PortAdapterLocation } from "#src/features/architecture/domain/model.js";
export type { ArchitectureContractTransition, ArchitectureTransitionLocation } from "#src/features/architecture/domain/model.js";
export type { ConfigureFastifyRoutesChangeRequest } from "#src/features/architecture/domain/model.js";
/** Declared relations of selected examples; never reads or analyzes consumer code. */
export function getDeclaredPortAdapterRelations(reference: ReferenceArchitecture,
  options?: { readonly examples?: readonly { readonly id: string; readonly owner: string }[] }): PortAdapterGraph;
export type { ArchitectureContractComparison } from "#src/features/changes/composition/decision-preview.js";
type ArchitectureChangeComparison = ArchitectureChangeModelComparison<ArchitectureContractComparison>;
export type { DecisionPreviewInput, ArchitectureDecisionCandidate, ArchitectureDecisionPreview, DecisionPreviewConflict, DecisionConfigurationChange } from "#src/features/changes/composition/decision-preview.js";
export type { RuleApplication, RuleApplicationModel, RuleApplicationComparison } from "#src/features/rules/domain/rule-applications.js";
export function previewArchitectureDecision(input: DecisionPreviewInput): ArchitectureDecisionPreview;
export function reconcileArchitectureDecision(input: DecisionPreviewInput): ArchitectureDecisionCandidate;
export function resolveRuleApplications(input?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  /** Observed package layer roots. Flat packages have no role applications. */
  readonly packageRoles?: readonly { readonly owner: string; readonly packagePath: string; readonly path: string; readonly excludedPaths?: readonly string[]; readonly role: string; readonly layout: "layered" | "auto" }[];
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}): RuleApplicationModel;
export function compareRuleApplications(before: RuleApplicationModel, after: RuleApplicationModel): RuleApplicationComparison;
export type {
  PolicyEffectKind,
  PolicyEffectPurpose,
  PolicyEffectApplicability,
  PolicyEffectPermission,
  PolicyEffectPresence,
  PolicyEffectInput,
  PolicyEffectSelector,
  PolicyEffectDefinition,
  PolicyEffectDecisionMetadata,
  PolicyEffectCatalog,
  PolicyEffectInstance,
  PolicyEffectMetadata,
  ArchitecturePolicyModel,
  PolicyModelBoundary,
  ResolvedPolicyEffect,
  PolicyEffectEvaluation,
  PolicyEffectProjectionSupport,
  PolicyEffectContext,
  PolicyEffectContextInput,
  PolicyEffectLocation,
  ArchitecturePolicyProjection,
  ArchitecturePolicyInspection,
  ArchitectureControlExplanation,
  PolicyEffectComparison,
  PolicyEffectComparisonEntry,
  RuleArchitectureMetadata,
  ArchitectureRequirement,
  ArchitectureLayer,
  ArchitectureScope,
  ArchitectureRecordScope,
  ArchitectureRecordSource,
  ArchitectureNodeKind,
  ArchitectureNodePresence,
  ArchitectureFileRequirement,
  ArchitectureCoverage,
  ArchitectureContentKind,
  ArchitectureSeedSelection,
  ArchitectureStatePolicy,
  SemanticIdentity,
  ArchitectureNodeContribution,
  ArchitectureFlowDefinition,
  ArchitectureDecisionOption,
  ArchitectureDecisionDefinition,
  ArchitectureExtensionDefinition,
  ArchitectureModuleDefinition,
  ArchitectureBlueprintDefinition,
  ArchitecturePolicyCheckDefinition,
  ArchitecturePolicyDefinition,
  ArchitectureConfigurationCategory,
  ArchitectureDecisionCatalog,
  ArchitecturePresetDefinition,
  ArchitecturePresetSelection,
  ArchitecturePresetRecord,
  ArchitectureSelections,
  ArchitectureFeatureSelections,
  ArchitectureLayerPaths,
  DecisionArchitectureInput,
  ArchitectureInput,
  ExplicitArchitectureFeature,
  ExplicitArchitecture,
  ExplicitArchitectureIssue,
  ExplicitArchitectureOptions,
  NormalizedDecisionArchitecture,
  NormalizedArchitecture,
  ArchitectureDecisionRecord,
  ArchitectureExtensionRecord,
  ArchitectureOrigin,
  ArchitectureReferenceNode,
  DecisionArchitectureReferenceNode,
  ArchitectureModuleRecord,
  ArchitecturePolicyBinding,
  ArchitectureFlow,
  ArchitectureNodeInspection,
  ArchitectureOptionReason,
  ArchitectureChoiceOption,
  ArchitectureOptions,
  ControlStatus,
  ControlExecutor,
  ExecutionEvidence,
  ControlCoverage,
  ArchitecturePathResolution,
  DecisionReferenceArchitecture,
  ReferenceArchitecture,
  ImportBoundaryEndpoint,
  ImportBoundaryPolicy,
  ImportBoundaryCatalog,
  ArchitectureImportContext,
  ArchitectureImportExplicitPortPolicy,
  ArchitectureImportPortAdapterPolicy,
  ArchitectureImportModel,
  ArchitectureImportStatus,
  ArchitectureImportTarget,
  ArchitectureImportProjection,
  ArchitectureSeedEntry,
  ArchitectureSeedPlan,
  SeedSelection,
  SeedPaths,
  SeedRuntime,
  SeedRuntimeAdapter,
  SeedDesign,
  SeedProjectEntry,
  SeedProject,
  SeedDesignOptions,
  SeedPresetMetadata,
  ArchitectureChangeScope,
  ApplicationChangeScope,
  ArchitectureContractChangeRequest,
  AddFeatureApplicationScope,
  ArchitectureChangeRequest,
  ConfigurePortsAndAdaptersChangeRequest,
  ConfigurePackagePortsChangeRequest,
  ArchitectureChangeObservation,
  ArchitectureValueChange,
  ArchitectureBoundaryShape,
  ArchitecturePortTransitionPreview,
  ArchitectureChangeComparison,
  ReferenceArchitecturePaths,
  ReferenceArchitectureOptions,
  ArchitectureJsonSchema,
  ClientTestingOptions,
  ApplicationDeclaration,
  Applications,
  ResolvedClientApplication,
  ClientTestingPlan,
  PackageTestingOptions,
  LibraryIntegrationPackage,
  LibraryIntegrationDefinition,
  LibraryIntegrationCatalog,
  ResolvedLibraryIntegration,
} from "#src/features/architecture/domain/model.js";

export function materializeArchitecture(
  input: ArchitectureInput | ExplicitArchitecture | null,
  options?: ExplicitArchitectureOptions,
): ExplicitArchitecture | null;
export function validateExplicitArchitecture(
  value: unknown,
  options?: ExplicitArchitectureOptions,
): ExplicitArchitectureIssue[];

export function getArchitectureOptions(reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode | null, options?: { featureName?: string }): ArchitectureOptions;
export function resolveArchitecturePolicyModel(options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly Pick<ArchitectureReferenceNode, "path" | "kind">[];
}): ArchitecturePolicyModel;
export function getArchitecturePolicyProjection(model: ArchitecturePolicyModel, selector:
  | { readonly effectId: string; readonly policyId?: never; readonly owner?: string }
  | { readonly policyId: string; readonly effectId?: never; readonly owner?: string }): ArchitecturePolicyProjection;
export function getArchitecturePolicyInspection(model: ArchitecturePolicyModel, options: {
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}): ArchitecturePolicyInspection;
export function explainArchitectureControl(model: ArchitecturePolicyModel, options: {
  readonly ruleId: string;
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}): ArchitectureControlExplanation;
export function comparePolicyEffects(before: ArchitecturePolicyModel, after: ArchitecturePolicyModel): PolicyEffectComparison;
export function getControlCoverage(options?: {
  rules?: readonly string[]; reviews?: ArchitectureNodeInspection["reviews"]; path?: string | null;
  definitions?: readonly { readonly code: string; readonly capability?: string | null; readonly certainty?: string;
    readonly defaultSeverity?: string; readonly executors: readonly ControlExecutor[] }[];
  controls?: Readonly<Record<string, { readonly enabled: boolean; readonly severity?: string | null; readonly exceptions?: readonly string[] }>> | null;
  exceptedRules?: readonly string[]; ignored?: boolean; ignoredRules?: readonly string[]; availableExecutors?: readonly ControlExecutor[] | null; unknownExecutors?: readonly ControlExecutor[];
  providerStates?: Readonly<Record<string, { readonly enabled?: boolean; readonly selected?: boolean }>>;
  execution?: ExecutionEvidence | null; diagnostics?: ControlCoverage["rules"][number]["findings"];
  ruleApplications?: RuleApplicationModel | null;
}): ControlCoverage;

export const importBoundaryPolicyCatalog: ImportBoundaryCatalog;
export function validateImportBoundaryCatalog(catalog?: ImportBoundaryCatalog): ImportBoundaryCatalog;
export function evaluateImportBoundaryPolicies(input: {
  readonly from: ImportBoundaryEndpoint;
  readonly to: ImportBoundaryEndpoint;
  readonly dependencyKind?: "import" | "export";
  readonly profile?: boolean;
}, options?: { readonly catalog?: ImportBoundaryCatalog }): readonly ImportBoundaryPolicy[];

export function resolveArchitectureImportModel(options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly ArchitectureReferenceNode[];
}): ArchitectureImportModel;
export function getArchitectureImportProjection(model: ArchitectureImportModel, sourcePath: string): ArchitectureImportProjection;
export const seedRuntimeCatalog: Readonly<Record<SeedRuntime, SeedRuntimeAdapter>>;

export function getArchitectureSeedPlan(reference: ReferenceArchitecture, options?: {
  readonly includeRoots?: readonly ("packages" | "tests")[];
  readonly selection?: Partial<SeedSelection>;
}): ArchitectureSeedPlan;
export function createSeedDesign(options?: SeedDesignOptions): SeedDesign;
export function getSeedPresets(): SeedPresetMetadata[];
export function createSeedDesignFromPreset(id: string, overrides?: SeedDesignOptions): SeedDesign;
export function createSeedProject(design: SeedDesign): SeedProject;
export function getSeedCatalogFingerprint(): string;
export function normalizeSeedSelection(selection?: Partial<SeedSelection>): SeedSelection;
export function normalizeScaffolding(value?: { readonly version: 1; readonly selection?: Partial<SeedSelection>; readonly runtime?: SeedRuntime }): { readonly version: 1; readonly selection: SeedSelection; readonly runtime: SeedRuntime };

export function compareArchitectureChange(options: {
  readonly contract: Readonly<Record<string, unknown>>;
  readonly change: ArchitectureContractChangeRequest;
  readonly observation?: ArchitectureChangeObservation;
  readonly featureNames?: readonly string[];
  readonly paths?: Readonly<Record<string, string | null>>;
}): ArchitectureChangeComparison;

/** Supported transition guidance for design edits; no observed repository or check execution. */
export function compareArchitectureTransitions(options: {
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
  readonly featureNames?: readonly string[];
  readonly paths?: Readonly<Record<string, string | null>>;
}): readonly ArchitectureChangeComparison[];

export function createReferenceArchitecture(options?: ReferenceArchitectureOptions<ArchitectureInput>): DecisionReferenceArchitecture;

export function normalizeArchitecture(value?: ArchitectureInput | null): NormalizedArchitecture | null;

export function setArchitectureExtension<T extends ArchitectureSelections>(
  choices: T,
  id: string,
  enabled: boolean,
): Omit<T, "decisions" | "extensions"> & Pick<ArchitectureSelections, "decisions" | "extensions">;

export function validateArchitectureCatalog(
  catalog: ArchitectureDecisionCatalog,
  options?: { readonly ruleIds?: readonly string[] },
): { readonly extensionOrder: readonly string[] };

export const architectureDecisionCatalog: ArchitectureDecisionCatalog;
export function getPolicyEffectMetadata(references?: readonly DecisionReferenceArchitecture[]): PolicyEffectMetadata;
export function getRuleArchitectureMetadata(ruleId: string): RuleArchitectureMetadata;
export function validatePolicyEffectDefinitions(catalog: ArchitectureDecisionCatalog, options?: { readonly ruleIds?: readonly string[] }): PolicyEffectCatalog;
export function validatePolicyEffectInstances(catalog: ArchitectureDecisionCatalog, instances: readonly PolicyEffectInstance[]): readonly PolicyEffectInstance[];
export function validatePolicyEffectRegistry(catalog?: ArchitectureDecisionCatalog, registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>): PolicyEffectCatalog;
export const architectureConfigSchema: ArchitectureJsonSchema;
export const repositoryConfigSchema: ArchitectureJsonSchema;
export const applicationCatalog: {
  readonly version: number;
  readonly defaultId: string;
  readonly defaultRoot: string;
  readonly kinds: Readonly<Record<"react-client", { readonly label: string; readonly description: string; readonly directories: Readonly<Record<"source" | "features" | "tests", string>> }>>;
};
export const applicationsConfigSchema: Readonly<Record<string, unknown>>;
export function normalizeApplications(value: Applications): Applications;
export function resolveClientApplication(value: Applications): ResolvedClientApplication;
export function resolveApplicationPaths(value: Applications, paths?: Partial<ReferenceArchitecturePaths>, options?: { readonly allowResolved?: boolean }): ReferenceArchitecturePaths;
export const clientTestingCatalog: {
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly module: "tests";
  readonly scope: "application";
  readonly affects: readonly string[];
  readonly identity: { readonly icon: string; readonly accent: string };
  readonly decisions: Readonly<Record<keyof ClientTestingOptions, {
    readonly label: string; readonly description: string;
    readonly options: Readonly<Record<string, { readonly label: string; readonly description: string }>>;
  }>>;
  readonly defaults: Required<ClientTestingOptions>;
  readonly options: Readonly<Record<keyof ClientTestingOptions, readonly string[]>>;
  readonly review: readonly string[];
  readonly devDependencies: Readonly<Record<string, string>>;
};

export const repositoryConfigurationCatalog: Readonly<Record<string, unknown>>;
export function materializeRepositoryConfig(
  input?: Readonly<Record<string, unknown>>,
  options?: { readonly featureNames?: readonly string[]; readonly includeSeedPackageContracts?: boolean },
): Record<string, unknown>;

export function normalizeClientTesting(value?: ClientTestingOptions): Required<ClientTestingOptions>;
export function resolveClientTesting(paths: ReferenceArchitecturePaths, client?: ClientTestingOptions): ClientTestingPlan;
export function normalizePackageTesting(value: PackageTestingOptions): Required<PackageTestingOptions>;
export function resolvePackageTesting(paths: ReferenceArchitecturePaths, entry: PackageTestingOptions): Omit<ClientTestingPlan, "environment" | "setupFile" | "e2eRoot"> & {
  readonly environment: "node" | "jsdom";
  readonly setupFile: string | null;
  readonly e2eRoot: null;
};
export const libraryIntegrationCatalog: LibraryIntegrationCatalog;
export function validateLibraryIntegrationCatalog(catalog?: LibraryIntegrationCatalog, options?: { readonly architectureCatalog?: ArchitectureDecisionCatalog; readonly ruleIds?: readonly string[] }): LibraryIntegrationCatalog;
export function resolveLibraryIntegrations(reference: DecisionReferenceArchitecture, options?: { readonly catalog?: LibraryIntegrationCatalog }): ResolvedLibraryIntegration[];
export function collectLibraryIntegrationDependencies(references: readonly DecisionReferenceArchitecture[], options?: { readonly catalog?: LibraryIntegrationCatalog }): Record<string, string>;
export function getSeedExampleAvailability(id: string, reference: DecisionReferenceArchitecture): { readonly available: boolean; readonly reasons: readonly string[] };
/** Null permits omission; otherwise explains the architecture or dependency constraint. */
export function getSeedExclusionReason(node: ArchitectureReferenceNode, reference?: DecisionReferenceArchitecture): string | null;
export function getNodeInspection(
  node: ArchitectureReferenceNode,
  decisions?: readonly ArchitectureDecisionRecord[],
  policies?: readonly ArchitecturePolicyBinding[],
  flows?: readonly ArchitectureFlow[],
  presets?: readonly ArchitecturePresetRecord[],
): ArchitectureNodeInspection;
export function resolveArchitecturePath(
  reference: DecisionReferenceArchitecture,
  path: string,
  kind?: ArchitectureNodeKind | "unknown",
): ArchitecturePathResolution;

export type ReviewEvidenceStatus = "observed" | "not-run" | "unknown" | "error" | "disabled" | "excepted" | "stale";
export interface AnalysisReviewFingerprintComparison {
  readonly status: "current" | "stale" | "unknown";
  readonly expected: string | null;
  readonly actual: string | null;
}
export interface AnalysisReviewGraphs {
  readonly imports: {
    readonly apiVersion: "monoatlas.review-import-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly edges: readonly Readonly<Record<string, unknown>>[];
    readonly unknown: readonly unknown[];
    readonly errors: readonly unknown[];
    readonly provenance: "analysis.graph.edges" | null;
  };
  readonly allowedDependencies: {
    readonly apiVersion: "monoatlas.review-allowed-dependencies/v1";
    readonly status: "declared" | "unknown";
    readonly declarations: readonly {
      readonly owner: RepositoryOwner;
      readonly packageId: string | null;
      readonly packageName: string | null;
      readonly allowedDependencies: readonly string[] | null;
      readonly status: "declared" | "unrestricted" | "unknown";
      readonly provenance: string;
    }[];
  };
  readonly ports: {
    readonly apiVersion: "monoatlas.review-ports-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly sources: readonly { readonly provenance: string; readonly graph: Readonly<Record<string, unknown>> }[];
  };
  readonly api: {
    readonly apiVersion: "monoatlas.review-api-graph/v1";
    readonly status: ReviewEvidenceStatus;
    readonly entries: readonly unknown[];
    readonly declarationEntries: readonly unknown[];
    readonly unknown: readonly unknown[];
    readonly errors: readonly unknown[];
    readonly provenance: "analysis.graph.packageContractFacts" | null;
  };
}
export interface AnalysisReviewProjection {
  readonly apiVersion: "monoatlas.analysis-review/v1";
  readonly status: string;
  readonly validation: { readonly status: "valid" | "invalid"; readonly issues: readonly { readonly code: string; readonly field: string; readonly message: string }[] };
  /** The original CLI report object, preserved without normalization or mutation. */
  readonly report: unknown;
  /** Original input text when imported from a CLI JSON file; identical to report for object input. */
  readonly original: unknown;
  readonly source: {
    readonly apiVersion: string | null;
    readonly analyzerVersion: string | null;
    readonly configFingerprint: string | null;
    readonly inputFingerprint: string | null;
    readonly freshness?: string;
  };
  readonly freshness: { readonly status: "current" | "stale" | "unknown"; readonly configuration: AnalysisReviewFingerprintComparison; readonly input: AnalysisReviewFingerprintComparison };
  readonly graphs: AnalysisReviewGraphs | null;
  readonly analysis: {
    readonly status: string;
    readonly errors: readonly unknown[];
    readonly diagnostics: readonly unknown[];
    readonly execution: unknown;
    readonly coverage: unknown;
    readonly unknown: readonly unknown[];
    readonly limitations: readonly unknown[];
    readonly freshness: unknown;
  } | null;
  readonly execution: { readonly status: "not-run" };
}
export function readAnalysisReviewReport(
  report: unknown,
  expected?: { readonly expectedConfigFingerprint?: string; readonly expectedInputRevision?: string },
): AnalysisReviewProjection;
export interface AnalysisReportChanges {
  readonly introduced: readonly Readonly<Record<string, unknown>>[];
  readonly resolved: readonly Readonly<Record<string, unknown>>[];
  readonly unchangedCount: number;
  readonly changed: readonly { readonly before: Readonly<Record<string, unknown>>; readonly after: Readonly<Record<string, unknown>> }[];
  readonly status?: string;
  readonly uncertain?: { readonly introduced: number; readonly resolved: number };
}
export interface AnalysisReportComparison {
  readonly apiVersion: "monoatlas.analysis-comparison/v1";
  readonly status: "invalid" | "changed" | "unchanged";
  readonly validation: { readonly status: "valid" | "invalid"; readonly before: readonly unknown[]; readonly after: readonly unknown[] };
  readonly findings: AnalysisReportChanges;
  readonly policyChanges: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly dependencies: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly publicContracts: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly verification: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly freshness: Readonly<Record<string, unknown>>;
  readonly limitations: readonly string[];
}
export function compareAnalysisReports(
  before: unknown,
  after: unknown,
  options?: { readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
): AnalysisReportComparison;
export interface RepositoryDesignComparison {
  readonly apiVersion: "monoatlas.repository-design-comparison/v1";
  readonly status: "changed" | "unchanged";
  readonly beforeFingerprint: string;
  readonly afterFingerprint: string;
  readonly changes: readonly Readonly<Record<string, unknown>>[];
  readonly affectedOwners: readonly { readonly kind: string; readonly id: string; readonly owner?: RepositoryOwner; readonly before: RepositoryOwner | null; readonly after: RepositoryOwner | null }[];
  readonly consumers: { readonly before: { readonly status: ReviewEvidenceStatus; readonly edges: readonly Readonly<Record<string, unknown>>[] }; readonly after: { readonly status: ReviewEvidenceStatus; readonly edges: readonly Readonly<Record<string, unknown>>[] } };
  readonly systemImpact: {
    readonly before: { readonly side: "before"; readonly status: "declared" | "not-applicable"; readonly operations: readonly Readonly<Record<string, unknown>>[]; readonly consumers: readonly Readonly<Record<string, unknown>>[] };
    readonly after: { readonly side: "after"; readonly status: "declared" | "not-applicable"; readonly operations: readonly Readonly<Record<string, unknown>>[]; readonly consumers: readonly Readonly<Record<string, unknown>>[] };
  };
  readonly manualTasks: readonly { readonly owner: { readonly kind: string; readonly id?: string; readonly owner?: RepositoryOwner }; readonly status: "planned"; readonly reason: string }[];
  readonly execution: { readonly status: "not-run" };
}
export function compareRepositoryDesigns(
  before: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  after: RepositoryModelConfig | AuthoredRepositoryConfig | RepositoryDesign,
  options?: { readonly beforeReport?: unknown; readonly afterReport?: unknown; readonly beforeInputRevision?: string; readonly afterInputRevision?: string },
): RepositoryDesignComparison;
export interface RepositoryDesignGraphs {
  readonly apiVersion: "monoatlas.repository-design-graphs/v1";
  readonly imports: { readonly status: "not-run"; readonly edges: readonly []; readonly unknown: readonly []; readonly provenance: null };
  readonly allowedDependencies: { readonly status: "declared" | "unknown"; readonly declarations: AnalysisReviewGraphs["allowedDependencies"]["declarations"] };
  readonly ports: {
    readonly status: "not-run";
    readonly unitGraphs: readonly { readonly owner: RepositoryOwner; readonly applicationId: string; readonly unitId: string; readonly graph: PortAdapterGraph; readonly provenance: string }[];
    readonly packageGraphs: readonly { readonly owner: RepositoryOwner; readonly packageId: string; readonly feature?: string; readonly graph: PortAdapterGraph; readonly provenance: string }[];
    readonly serverDeclarations: readonly { readonly owner: RepositoryOwner; readonly applicationId: string; readonly unitId: string; readonly enabled: boolean; readonly provenance: string }[];
  };
  readonly api: {
    readonly status: "declared" | "not-applicable";
    readonly nodes: readonly Readonly<Record<string, unknown>>[];
    readonly edges: readonly { readonly kind: "operation-contract" | "consumer-contract"; readonly source: string; readonly target: string; readonly provenance: string }[];
    readonly provenance: "config.system" | null;
  };
  readonly execution: { readonly status: "not-run" };
}
export function getRepositoryDesignGraphs(config: RepositoryModelConfig): RepositoryDesignGraphs;

export const CONSUMER_TYPESCRIPT_VERSION: string;

export function configureInventoryReservationExample(config: RepositoryModelConfig): RepositoryModelConfig;

export interface ArchitectureExplanationNode {
  readonly label: string;
  readonly values: readonly string[];
  readonly location: string;
  readonly identity?: SemanticIdentity;
  readonly state?: "Requested" | "Selected";
}
export interface ArchitectureChoiceRelationship {
  readonly source: ArchitectureExplanationNode;
  readonly target: ArchitectureExplanationNode;
  readonly satisfied: boolean;
  readonly actual: string;
  readonly actualLabel?: string;
  readonly action: string;
  readonly conditions?: readonly ArchitectureExplanationNode[];
}
export interface ArchitectureChoiceExplanation {
  readonly subject: ArchitectureExplanationNode;
  readonly description: string;
  readonly relationships: readonly ArchitectureChoiceRelationship[];
  readonly notes: readonly string[];
  readonly technical: readonly { readonly code: string; readonly message: string }[];
  readonly guidanceTitle?: string;
}
export type ArchitectureChoiceRequest =
  | { readonly kind: "decision"; readonly id: string; readonly value: string }
  | { readonly kind: "preset"; readonly id: string; readonly value: string }
  | { readonly kind: "extension"; readonly id: string; readonly value: boolean };
export function isArchitectureDecisionVisible(reference: DecisionReferenceArchitecture, decisionId: string): boolean;
export function choiceLocation(scope: string, featureName?: string): string;
export function decisionExplanationNode(id: string, values: readonly string[], featureName?: string): ArchitectureExplanationNode;
export function extensionRelationships(reference: DecisionReferenceArchitecture, source: ArchitectureExplanationNode,
  requirement: ArchitectureRequirement | undefined, featureName?: string): ArchitectureChoiceRelationship[];
export function explainArchitectureChoice(reference: DecisionReferenceArchitecture, featureName: string | undefined,
  request: ArchitectureChoiceRequest, availability: ArchitectureChoiceOption<string | boolean>): ArchitectureChoiceExplanation;
