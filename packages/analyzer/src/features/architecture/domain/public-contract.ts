import {
  applicationCatalog, applicationsConfigSchema, normalizeApplications, resolveClientApplication,
  resolveApplicationPaths,
} from "#src/features/architecture/domain/applications.js";
import type { AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import { getChoiceOptionGuide } from "#src/features/architecture/domain/choice-guide.js";
import {
  clientTestingCatalog, normalizeClientTesting, resolveClientTesting, normalizePackageTesting,
  resolvePackageTesting,
} from "#src/features/architecture/domain/client-testing.js";
import { setArchitectureExtension } from "#src/features/architecture/domain/decisions.js";
import { materializeArchitecture, validateExplicitArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { validateLibraryIntegrationCatalog, resolveLibraryIntegrations, collectLibraryIntegrationDependencies } from "#src/features/architecture/domain/library-integrations.js";
import type {
  ArchitectureInput, DecisionReferenceArchitecture, ArchitectureJsonSchema, ArchitectureContentKind,
  ExplicitArchitecture, ExplicitArchitectureOptions, ExplicitArchitectureIssue, ReferenceArchitectureOptions,
  NormalizedArchitecture, ArchitectureSelections, ArchitectureDecisionCatalog, Applications,
  ResolvedClientApplication, ReferenceArchitecturePaths, ClientTestingOptions, ClientTestingPlan,
  PackageTestingOptions, LibraryIntegrationCatalog, ResolvedLibraryIntegration,
} from "#src/features/architecture/domain/model.types.js";
import { authoredRepositoryConfigSchema } from "#src/features/architecture/domain/owner-architecture-schema.js";
import { packageLayerDefaults, renderPackageBlueprint } from "#src/features/architecture/domain/package-blueprints.js";
import { packageArchitecturePaths } from "#src/features/architecture/domain/package-layers.js";
import type { AddPackageChangeRequest, SystemSeedOptions } from "#src/features/architecture/domain/public-contract.types.js";
import { createReferenceArchitecture, normalizeArchitecture } from "#src/features/architecture/domain/reference.js";
import { repositoryConfigurationCatalog, materializeRepositoryConfig } from "#src/features/architecture/domain/repository-configuration.js";
import { isRepositoryDesign } from "#src/features/architecture/domain/repository-design.js";
import { repositoryModelConfigSchema, architectureConfigSchemas } from "#src/features/architecture/domain/repository-model-schema.js";
import type { ServerArchitectureConfig, RepositoryPackage, PackageContract, PackageCapability } from "#src/features/architecture/domain/repository-model.types.js";
import { getRoleGuide } from "#src/features/architecture/domain/role-guide.js";
import { normalizeSeedSelection, normalizeScaffolding } from "#src/features/architecture/domain/scaffolding.js";
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import type { SeedSelection, SeedRuntime } from "#src/features/architecture/domain/seed-model.types.js";
import { createServerArchitecture } from "#src/features/architecture/domain/server-architecture.js";
import { createSystemSeedDesign } from "#src/features/architecture/domain/system-seed.js";
import type { SystemSeedDesign } from "#src/features/architecture/domain/system-seed.types.js";
import type { UiArchitectureInput, UiExplicitArchitecture, UiNormalizedArchitecture, UiPackagePolicy } from "#src/features/architecture/domain/ui-presentation-policy.types.js";
import { validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";

export const publicGetChoiceOptionGuide: (id: string, value: string) => string | undefined = getChoiceOptionGuide;

export const publicGetRoleGuide: (role: string) => { label: string; purpose: string; example: string; avoid: string } = getRoleGuide;

export const publicRepositoryModelConfigSchema: Readonly<Record<string, unknown>> = repositoryModelConfigSchema;

export const publicArchitectureConfigSchemas: Readonly<Record<"react-client" | "node-server" | "package", ArchitectureJsonSchema>> = architectureConfigSchemas;

export const publicIsRepositoryDesign: (input: unknown) => boolean = isRepositoryDesign;

export const publicCreateServerArchitecture: (input?: { readonly units?: readonly string[]; readonly portsAndAdapters?: boolean; readonly modules?: ServerArchitectureConfig["modules"]; readonly entries?: Partial<ServerArchitectureConfig["entries"]> }) => ServerArchitectureConfig = createServerArchitecture;

export const publicCreateSystemSeedDesign: (input?: SystemSeedOptions | SystemSeedDesign |
  (Pick<SystemSeedDesign, "applications"> & Partial<Pick<SystemSeedDesign, "exposeHeadRoutes">>)) => SystemSeedDesign = createSystemSeedDesign;

export const publicPackageArchitecturePaths: (policy: RepositoryPackage["policy"]) => readonly {
  readonly feature?: string; readonly role: string; readonly path: string;
}[] = packageArchitecturePaths;

export const publicPackageLayerDefaults: (featureFirst?: boolean) => RepositoryPackage["policy"]["layers"] = packageLayerDefaults;

type PackageBlueprintResult<TPolicy> = {
  readonly capabilities: readonly PackageCapability[];
  readonly contract: PackageContract;
  readonly policy: TPolicy;
  readonly files: readonly { readonly path: string; readonly contents: string; readonly contentKind: ArchitectureContentKind }[];
};
type PackageBlueprintOptions = Pick<AddPackageChangeRequest, "name" | "blueprint" | "distribution" | "examples" | "policy"> & {
  readonly architectureDefaults?: AuthoredRepositoryConfigV4["defaults"]["package"];
};
export const publicRenderPackageBlueprint = renderPackageBlueprint as {
  (input: PackageBlueprintOptions): PackageBlueprintResult<RepositoryPackage["policy"]>;
  (input: Omit<PackageBlueprintOptions, "policy"> & { readonly policy: UiPackagePolicy }): PackageBlueprintResult<UiPackagePolicy>;
};

export const publicMaterializeArchitecture = materializeArchitecture as {
  (input: ArchitectureInput | ExplicitArchitecture | null, options?: ExplicitArchitectureOptions): ExplicitArchitecture | null;
  (input: UiArchitectureInput | UiExplicitArchitecture, options?: ExplicitArchitectureOptions): UiExplicitArchitecture;
};

export const publicValidateExplicitArchitecture: (
  value: unknown,
  options?: ExplicitArchitectureOptions,
) => ExplicitArchitectureIssue[] = validateExplicitArchitecture;

export const publicNormalizeSeedSelection: (selection?: Partial<SeedSelection>) => SeedSelection = normalizeSeedSelection;

export const publicNormalizeScaffolding: (value?: { readonly version: 1; readonly selection?: Partial<SeedSelection>; readonly runtime?: SeedRuntime }) => { readonly version: 1; readonly selection: SeedSelection; readonly runtime: SeedRuntime } = normalizeScaffolding;

export const publicCreateReferenceArchitecture = createReferenceArchitecture as {
  (options?: ReferenceArchitectureOptions<ArchitectureInput | ExplicitArchitecture>): DecisionReferenceArchitecture;
  (options: Omit<ReferenceArchitectureOptions<ArchitectureInput>, "architecture"> & { readonly architecture: UiArchitectureInput | UiExplicitArchitecture }): DecisionReferenceArchitecture;
};

export const publicNormalizeArchitecture = normalizeArchitecture as {
  (value?: ArchitectureInput | ExplicitArchitecture | null): NormalizedArchitecture | null;
  (value: UiArchitectureInput | UiExplicitArchitecture): UiNormalizedArchitecture;
};

export const publicSetArchitectureExtension: <T extends ArchitectureSelections>(
  choices: T,
  id: string,
  enabled: boolean,
) => Omit<T, "decisions" | "extensions"> & Pick<ArchitectureSelections, "decisions" | "extensions"> = setArchitectureExtension;

export const publicValidateArchitectureCatalog: (
  catalog: ArchitectureDecisionCatalog,
  options?: { readonly ruleIds?: readonly string[] },
) => { readonly extensionOrder: readonly string[] } = validateArchitectureCatalog;

export const publicArchitectureConfigSchema: ArchitectureJsonSchema = architectureConfigSchema;

export const repositoryConfigSchema: ArchitectureJsonSchema = authoredRepositoryConfigSchema;

export const publicApplicationCatalog: {
  readonly version: number;
  readonly defaultId: string;
  readonly defaultRoot: string;
  readonly kinds: Readonly<Record<"react-client", { readonly label: string; readonly description: string; readonly directories: Readonly<Record<"source" | "features" | "tests", string>> }>>;
} = applicationCatalog;

export const publicApplicationsConfigSchema: Readonly<Record<string, unknown>> = applicationsConfigSchema;

export const publicNormalizeApplications: (value: Applications) => Applications = normalizeApplications;

export const publicResolveClientApplication: (value: Applications) => ResolvedClientApplication = resolveClientApplication;

export const publicResolveApplicationPaths: (value: Applications, paths?: Partial<ReferenceArchitecturePaths>, options?: { readonly allowResolved?: boolean }) => ReferenceArchitecturePaths = resolveApplicationPaths;

export const publicClientTestingCatalog = clientTestingCatalog as {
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

export const publicRepositoryConfigurationCatalog: Readonly<Record<string, unknown>> = repositoryConfigurationCatalog;

export const publicMaterializeRepositoryConfig: (
  input?: Readonly<Record<string, unknown>>,
  options?: { readonly featureNames?: readonly string[]; readonly includeSeedPackageContracts?: boolean },
) => Record<string, unknown> = materializeRepositoryConfig;

export const publicNormalizeClientTesting: (value?: ClientTestingOptions) => Required<ClientTestingOptions> = normalizeClientTesting;

export const publicResolveClientTesting: (paths: ReferenceArchitecturePaths, client?: ClientTestingOptions) => ClientTestingPlan = resolveClientTesting;

export const publicNormalizePackageTesting: (value: PackageTestingOptions) => Required<PackageTestingOptions> = normalizePackageTesting;

export const publicResolvePackageTesting: (paths: ReferenceArchitecturePaths, entry: PackageTestingOptions) => Omit<ClientTestingPlan, "environment" | "setupFile" | "e2eRoot"> & {
  readonly environment: "node" | "jsdom";
  readonly setupFile: string | null;
  readonly e2eRoot: string;
} = resolvePackageTesting;

export const publicValidateLibraryIntegrationCatalog: (catalog?: LibraryIntegrationCatalog, options?: { readonly architectureCatalog?: ArchitectureDecisionCatalog; readonly ruleIds?: readonly string[] }) => LibraryIntegrationCatalog = validateLibraryIntegrationCatalog;

export const publicResolveLibraryIntegrations: (reference: DecisionReferenceArchitecture, options?: { readonly catalog?: LibraryIntegrationCatalog }) => ResolvedLibraryIntegration[] = resolveLibraryIntegrations;

export const publicCollectLibraryIntegrationDependencies: (references: readonly DecisionReferenceArchitecture[], options?: { readonly catalog?: LibraryIntegrationCatalog }) => Record<string, string> = collectLibraryIntegrationDependencies;
