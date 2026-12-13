import {
  applicationCatalog as implementApplicationCatalog,
  applicationsConfigSchema as implementApplicationsConfigSchema,
  normalizeApplications as implementNormalizeApplications,
  resolveClientApplication as implementResolveClientApplication,
  resolveApplicationPaths as implementResolveApplicationPaths,
} from "#src/features/architecture/domain/applications.js";
import {
  extensionRelationships as implementExtensionRelationships,
} from "#src/features/architecture/domain/choice-explanation.js";
import type {
  ArchitectureExplanationNode, ArchitectureChoiceRelationship,
} from "#src/features/architecture/domain/choice-explanation.js";
import {
  getChoiceOptionGuide as implementGetChoiceOptionGuide,
} from "#src/features/architecture/domain/choice-guide.js";
import {
  clientTestingCatalog as implementClientTestingCatalog,
  normalizeClientTesting as implementNormalizeClientTesting,
  resolveClientTesting as implementResolveClientTesting,
  normalizePackageTesting as implementNormalizePackageTesting,
  resolvePackageTesting as implementResolvePackageTesting,
} from "#src/features/architecture/domain/client-testing.js";
import {
  getArchitectureOptions as implementGetArchitectureOptions,
} from "#src/features/architecture/domain/decision-options.js";
import {
  setArchitectureExtension as implementSetArchitectureExtension,
} from "#src/features/architecture/domain/decisions.js";
import {
  materializeArchitecture as implementMaterializeArchitecture,
  validateExplicitArchitecture as implementValidateExplicitArchitecture,
} from "#src/features/architecture/domain/explicit-architecture.js";
import {
  validateImportBoundaryCatalog as implementValidateImportBoundaryCatalog,
  evaluateImportBoundaryPolicies as implementEvaluateImportBoundaryPolicies,
} from "#src/features/architecture/domain/import-boundary-policies.js";
import {
  resolveArchitectureImportModel as implementResolveArchitectureImportModel,
} from "#src/features/architecture/domain/import-model.js";
import {
  validateLibraryIntegrationCatalog as implementValidateLibraryIntegrationCatalog,
  resolveLibraryIntegrations as implementResolveLibraryIntegrations,
  collectLibraryIntegrationDependencies as implementCollectLibraryIntegrationDependencies,
} from "#src/features/architecture/domain/library-integrations.js";
import type {
  ArchitectureInput, DecisionReferenceArchitecture, ArchitectureReferenceNode,
  ArchitectureJsonSchema, ArchitectureContentKind, ReferenceArchitecture, PortAdapterGraph,
  ExplicitArchitecture, ExplicitArchitectureOptions, ExplicitArchitectureIssue, ArchitectureOptions,
  ArchitecturePolicyModel, ArchitecturePolicyProjection, ArchitectureNodeKind, ControlCoverage,
  ArchitecturePolicyInspection, ArchitectureControlExplanation, ImportBoundaryCatalog,
  ImportBoundaryEndpoint, ImportBoundaryPolicy, ArchitectureImportModel, SeedSelection, SeedRuntime,
  ReferenceArchitectureOptions, NormalizedArchitecture, ArchitectureSelections,
  ArchitectureDecisionCatalog, PolicyEffectCatalog, Applications, ResolvedClientApplication,
  ReferenceArchitecturePaths, ClientTestingOptions, ClientTestingPlan, PackageTestingOptions,
  LibraryIntegrationCatalog, ResolvedLibraryIntegration, ArchitectureDecisionRecord,
  ArchitecturePolicyBinding, ArchitectureFlow, ArchitecturePresetRecord, ArchitectureNodeInspection,
  ArchitecturePathResolution, ArchitectureRequirement,
} from "#src/features/architecture/domain/model.js";
import {
  getNodeInspection as implementGetNodeInspection,
  resolveArchitecturePath as implementResolveArchitecturePath,
} from "#src/features/architecture/domain/node-inspection.js";
import {
  authoredRepositoryConfigSchema as implementRepositoryConfigSchema,
} from "#src/features/architecture/domain/owner-architecture-config.js";
import {
  packageLayerDefaults as implementPackageLayerDefaults,
  renderPackageBlueprint as implementRenderPackageBlueprint,
} from "#src/features/architecture/domain/package-blueprints.js";
import {
  packageArchitecturePaths as implementPackageArchitecturePaths,
} from "#src/features/architecture/domain/package-layers.js";
import {
  validatePolicyEffectDefinitions as implementValidatePolicyEffectDefinitions,
} from "#src/features/architecture/domain/policy-effect-definitions.js";
import {
  getArchitecturePolicyProjection as implementGetArchitecturePolicyProjection,
  getArchitecturePolicyInspection as implementGetArchitecturePolicyInspection,
  explainArchitectureControl as implementExplainArchitectureControl,
} from "#src/features/architecture/domain/policy-projection.js";
import {
  getDeclaredPortAdapterRelations as implementGetDeclaredPortAdapterRelations,
} from "#src/features/architecture/domain/port-adapter-relations.js";
import {
  createReferenceArchitecture as implementCreateReferenceArchitecture,
  normalizeArchitecture as implementNormalizeArchitecture,
} from "#src/features/architecture/domain/reference.js";
import {
  repositoryConfigurationCatalog as implementRepositoryConfigurationCatalog,
  materializeRepositoryConfig as implementMaterializeRepositoryConfig,
} from "#src/features/architecture/domain/repository-configuration.js";
import {
  isRepositoryDesign as implementIsRepositoryDesign,
} from "#src/features/architecture/domain/repository-design.js";
import {
  repositoryModelConfigSchema as implementRepositoryModelConfigSchema,
  architectureConfigSchemas as implementArchitectureConfigSchemas,
} from "#src/features/architecture/domain/repository-model-schema.js";
import type {
  FastifyRuntimeOptions, ServerArchitectureConfig, RepositoryPackage, PackageContract,
  PackageCapability,
} from "#src/features/architecture/domain/repository-model.js";
import {
  getRoleGuide as implementGetRoleGuide,
} from "#src/features/architecture/domain/role-guide.js";
import {
  normalizeSeedSelection as implementNormalizeSeedSelection,
  normalizeScaffolding as implementNormalizeScaffolding,
} from "#src/features/architecture/domain/scaffolding.js";
import {
  architectureConfigSchema as implementArchitectureConfigSchema,
} from "#src/features/architecture/domain/schema.js";
import {
  getSeedExampleAvailability as implementGetSeedExampleAvailability,
  getSeedExclusionReason as implementGetSeedExclusionReason,
} from "#src/features/architecture/domain/seed-selection.js";
import {
  createServerArchitecture as implementCreateServerArchitecture,
} from "#src/features/architecture/domain/server-architecture.js";
import {
  createSystemSeedDesign as implementCreateSystemSeedDesign,
} from "#src/features/architecture/domain/system-seed.js";
import type {
  SystemSeedDesign,
} from "#src/features/architecture/domain/system-seed.js";
import {
  validateArchitectureCatalog as implementValidateArchitectureCatalog,
} from "#src/features/architecture/domain/validate-catalog.js";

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

export const getChoiceOptionGuide: (id: string, value: string) => string | undefined = implementGetChoiceOptionGuide;

export const getRoleGuide: (role: string) => { label: string; purpose: string; example: string; avoid: string } = implementGetRoleGuide;

export const repositoryModelConfigSchema: Readonly<Record<string, unknown>> = implementRepositoryModelConfigSchema;

export const architectureConfigSchemas: Readonly<Record<"react-client" | "node-server" | "package", ArchitectureJsonSchema>> = implementArchitectureConfigSchemas;

export const publicIsRepositoryDesign: (input: unknown) => boolean = implementIsRepositoryDesign;

export const publicCreateServerArchitecture: (input?: { readonly units?: readonly string[]; readonly portsAndAdapters?: boolean; readonly modules?: ServerArchitectureConfig["modules"]; readonly entries?: Partial<ServerArchitectureConfig["entries"]> }) => ServerArchitectureConfig = implementCreateServerArchitecture;

export const createSystemSeedDesign: (input?: SystemSeedOptions | SystemSeedDesign |
  (Pick<SystemSeedDesign, "applications"> & Partial<Pick<SystemSeedDesign, "exposeHeadRoutes">>)) => SystemSeedDesign = implementCreateSystemSeedDesign;

export const packageArchitecturePaths: (policy: RepositoryPackage["policy"]) => readonly {
  readonly feature?: string; readonly role: string; readonly path: string;
}[] = implementPackageArchitecturePaths;

export const publicPackageLayerDefaults: (featureFirst?: boolean) => RepositoryPackage["policy"]["layers"] = implementPackageLayerDefaults;

export const publicRenderPackageBlueprint: (input: Pick<AddPackageChangeRequest, "name" | "blueprint" | "distribution" | "examples" | "policy">) => {
  readonly capabilities: readonly PackageCapability[];
  readonly contract: PackageContract;
  readonly policy: RepositoryPackage["policy"];
  readonly files: readonly { readonly path: string; readonly contents: string; readonly contentKind: ArchitectureContentKind }[];
} = implementRenderPackageBlueprint;

export const publicGetDeclaredPortAdapterRelations: (reference: ReferenceArchitecture,
  options?: { readonly examples?: readonly { readonly id: string; readonly owner: string }[] }) => PortAdapterGraph = implementGetDeclaredPortAdapterRelations;

export const publicMaterializeArchitecture: (
  input: ArchitectureInput | ExplicitArchitecture | null,
  options?: ExplicitArchitectureOptions,
) => ExplicitArchitecture | null = implementMaterializeArchitecture;

export const validateExplicitArchitecture: (
  value: unknown,
  options?: ExplicitArchitectureOptions,
) => ExplicitArchitectureIssue[] = implementValidateExplicitArchitecture;

export const getArchitectureOptions: (reference: DecisionReferenceArchitecture, node: ArchitectureReferenceNode | null, options?: { featureName?: string }) => ArchitectureOptions = implementGetArchitectureOptions;

export const getArchitecturePolicyProjection: (model: ArchitecturePolicyModel, selector:
  | { readonly effectId: string; readonly policyId?: never; readonly owner?: string }
  | { readonly policyId: string; readonly effectId?: never; readonly owner?: string }) => ArchitecturePolicyProjection = implementGetArchitecturePolicyProjection;

export const getArchitecturePolicyInspection: (model: ArchitecturePolicyModel, options: {
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}) => ArchitecturePolicyInspection = implementGetArchitecturePolicyInspection;

export const explainArchitectureControl: (model: ArchitecturePolicyModel, options: {
  readonly ruleId: string;
  readonly path: string;
  readonly kind?: ArchitectureNodeKind | "unknown";
  readonly coverage?: ControlCoverage | null;
}) => ArchitectureControlExplanation = implementExplainArchitectureControl;

export const publicValidateImportBoundaryCatalog: (catalog?: ImportBoundaryCatalog) => ImportBoundaryCatalog = implementValidateImportBoundaryCatalog;

export const evaluateImportBoundaryPolicies: (input: {
  readonly from: ImportBoundaryEndpoint;
  readonly to: ImportBoundaryEndpoint;
  readonly dependencyKind?: "import" | "export";
  readonly profile?: boolean;
}, options?: { readonly catalog?: ImportBoundaryCatalog }) => readonly ImportBoundaryPolicy[] = implementEvaluateImportBoundaryPolicies;

export const resolveArchitectureImportModel: (options?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  readonly nodes?: readonly (Pick<ArchitectureReferenceNode, "path" | "kind"> & Partial<ArchitectureReferenceNode>)[];
}) => ArchitectureImportModel = implementResolveArchitectureImportModel;

export const publicNormalizeSeedSelection: (selection?: Partial<SeedSelection>) => SeedSelection = implementNormalizeSeedSelection;

export const publicNormalizeScaffolding: (value?: { readonly version: 1; readonly selection?: Partial<SeedSelection>; readonly runtime?: SeedRuntime }) => { readonly version: 1; readonly selection: SeedSelection; readonly runtime: SeedRuntime } = implementNormalizeScaffolding;

export const publicCreateReferenceArchitecture: (options?: ReferenceArchitectureOptions<ArchitectureInput | ExplicitArchitecture>) => DecisionReferenceArchitecture = implementCreateReferenceArchitecture;

export const publicNormalizeArchitecture: (value?: ArchitectureInput | ExplicitArchitecture | null) => NormalizedArchitecture | null = implementNormalizeArchitecture;

export const setArchitectureExtension: <T extends ArchitectureSelections>(
  choices: T,
  id: string,
  enabled: boolean,
) => Omit<T, "decisions" | "extensions"> & Pick<ArchitectureSelections, "decisions" | "extensions"> = implementSetArchitectureExtension;

export const publicValidateArchitectureCatalog: (
  catalog: ArchitectureDecisionCatalog,
  options?: { readonly ruleIds?: readonly string[] },
) => { readonly extensionOrder: readonly string[] } = implementValidateArchitectureCatalog;

export const validatePolicyEffectDefinitions: (catalog: ArchitectureDecisionCatalog, options?: { readonly ruleIds?: readonly string[] }) => PolicyEffectCatalog = implementValidatePolicyEffectDefinitions;

export const architectureConfigSchema: ArchitectureJsonSchema = implementArchitectureConfigSchema;

export const repositoryConfigSchema: ArchitectureJsonSchema = implementRepositoryConfigSchema;

export const publicApplicationCatalog: {
  readonly version: number;
  readonly defaultId: string;
  readonly defaultRoot: string;
  readonly kinds: Readonly<Record<"react-client", { readonly label: string; readonly description: string; readonly directories: Readonly<Record<"source" | "features" | "tests", string>> }>>;
} = implementApplicationCatalog;

export const applicationsConfigSchema: Readonly<Record<string, unknown>> = implementApplicationsConfigSchema;

export const publicNormalizeApplications: (value: Applications) => Applications = implementNormalizeApplications;

export const publicResolveClientApplication: (value: Applications) => ResolvedClientApplication = implementResolveClientApplication;

export const publicResolveApplicationPaths: (value: Applications, paths?: Partial<ReferenceArchitecturePaths>, options?: { readonly allowResolved?: boolean }) => ReferenceArchitecturePaths = implementResolveApplicationPaths;

export const publicClientTestingCatalog = implementClientTestingCatalog as {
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

export const repositoryConfigurationCatalog: Readonly<Record<string, unknown>> = implementRepositoryConfigurationCatalog;

export const publicMaterializeRepositoryConfig: (
  input?: Readonly<Record<string, unknown>>,
  options?: { readonly featureNames?: readonly string[]; readonly includeSeedPackageContracts?: boolean },
) => Record<string, unknown> = implementMaterializeRepositoryConfig;

export const publicNormalizeClientTesting: (value?: ClientTestingOptions) => Required<ClientTestingOptions> = implementNormalizeClientTesting;

export const publicResolveClientTesting: (paths: ReferenceArchitecturePaths, client?: ClientTestingOptions) => ClientTestingPlan = implementResolveClientTesting;

export const publicNormalizePackageTesting: (value: PackageTestingOptions) => Required<PackageTestingOptions> = implementNormalizePackageTesting;

export const publicResolvePackageTesting: (paths: ReferenceArchitecturePaths, entry: PackageTestingOptions) => Omit<ClientTestingPlan, "environment" | "setupFile" | "e2eRoot"> & {
  readonly environment: "node" | "jsdom";
  readonly setupFile: string | null;
  readonly e2eRoot: string;
} = implementResolvePackageTesting;

export const validateLibraryIntegrationCatalog: (catalog?: LibraryIntegrationCatalog, options?: { readonly architectureCatalog?: ArchitectureDecisionCatalog; readonly ruleIds?: readonly string[] }) => LibraryIntegrationCatalog = implementValidateLibraryIntegrationCatalog;

export const publicResolveLibraryIntegrations: (reference: DecisionReferenceArchitecture, options?: { readonly catalog?: LibraryIntegrationCatalog }) => ResolvedLibraryIntegration[] = implementResolveLibraryIntegrations;

export const publicCollectLibraryIntegrationDependencies: (references: readonly DecisionReferenceArchitecture[], options?: { readonly catalog?: LibraryIntegrationCatalog }) => Record<string, string> = implementCollectLibraryIntegrationDependencies;

export const publicGetSeedExampleAvailability: (id: string, reference: DecisionReferenceArchitecture) => { readonly available: boolean; readonly reasons: readonly string[] } = implementGetSeedExampleAvailability;

export const publicGetSeedExclusionReason: (node: ArchitectureReferenceNode, reference?: DecisionReferenceArchitecture) => string | null = implementGetSeedExclusionReason;

export const publicGetNodeInspection: (
  node: ArchitectureReferenceNode,
  decisions?: readonly ArchitectureDecisionRecord[],
  policies?: readonly ArchitecturePolicyBinding[],
  flows?: readonly ArchitectureFlow[],
  presets?: readonly ArchitecturePresetRecord[],
) => ArchitectureNodeInspection = implementGetNodeInspection;

export const publicResolveArchitecturePath: (
  reference: DecisionReferenceArchitecture,
  path: string,
  kind?: ArchitectureNodeKind | "unknown",
) => ArchitecturePathResolution = implementResolveArchitecturePath;

export const extensionRelationships: (reference: DecisionReferenceArchitecture, source: ArchitectureExplanationNode,
  requirement: ArchitectureRequirement | undefined, featureName?: string) => ArchitectureChoiceRelationship[] = implementExtensionRelationships;
