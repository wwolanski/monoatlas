import type { ArchitectureChoiceLevel } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type { AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type { PortAdapterGraph, ImportBoundaryPolicy } from "#src/features/architecture/domain/import-boundaries.types.js";
import type {
  ArchitectureJsonSchema, ExplicitArchitecture, ClientTestingOptions, DecisionReferenceArchitecture,
  ArchitecturePolicyModel, ArchitectureNodeInspection, ArchitectureOptions, ArchitectureReferenceNode,
  ArchitecturePolicyInspection, ControlCoverage,
} from "#src/features/architecture/domain/model.types.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { PortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.types.js";
import type { StyleIntegrityContract } from "#src/features/architecture/domain/style-integrity-policy.types.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/domain/testing-system.types.js";

interface ServerStorageBinding {
  readonly composition: { readonly file: string; readonly export: string };
  readonly adapters: Readonly<Partial<Record<"memory" | "postgres", { readonly file: string; readonly export: string }>>>;
}

export interface ServerArchitectureConfig {
  readonly typedSwitchExhaustiveness?: true | null;
  readonly profile: "module-layered"; readonly version: 1;
  readonly directories: Readonly<Record<"source" | "units" | "tests" | "shared" | "bootstrap" | "assembly" | "plugins", string>>;
  readonly layers: Readonly<Record<"domain" | "application" | "infrastructure" | "composition" | "presentation", string>>;
  readonly modules: Readonly<Record<string, { readonly portsAndAdapters: boolean;
    readonly portsAndAdaptersLayout?: "flat" | "directional"; readonly storage?: "memory" | "postgres";
    readonly plannedStorage?: "memory" | "postgres"; readonly storageBinding?: ServerStorageBinding;
    readonly portable?: PortableArchitecture | null }>>;
  readonly entries: Readonly<Record<"public", string>>;
  readonly fastify?: FastifyArchitectureConfig;
  readonly logging?: { readonly requests: boolean; readonly redact: readonly string[]; readonly bootstrap?: string };
  readonly schedule?: ServerScheduleConfig;
  readonly workers?: ServerWorkersConfig;
}

export interface ServerRuntimeEntry { readonly file: string; readonly export: string }

export interface ServerRuntimeBootstrap { readonly file: string; readonly export: string | null }

export interface ServerRuntimeHandler { readonly module: string; readonly export: string }

export type ServerJobSchedule = { readonly everyMs: number } | { readonly time: string; readonly timeZone: string };

export interface ServerScheduleConfig {
  readonly version: 1;
  readonly bootstrap: ServerRuntimeBootstrap;
  readonly entry: ServerRuntimeEntry;
  readonly jobs: readonly { readonly id: string; readonly handler: ServerRuntimeHandler; readonly schedule: ServerJobSchedule }[];
}

export interface ServerWorkersConfig {
  readonly version: 1;
  readonly bootstrap: ServerRuntimeBootstrap;
  readonly entry: ServerRuntimeEntry;
  readonly queues: readonly string[];
  readonly consumers: readonly { readonly id: string; readonly queue: string; readonly handler: ServerRuntimeHandler }[];
  readonly adapter: { readonly kind: "memory" } | ({ readonly kind: "custom" } & ServerRuntimeEntry);
  readonly libraries: readonly string[];
}

export interface FastifyRuntimeOptions {
  readonly cors: {
    readonly origin: { readonly value: string } | { readonly env: string };
    readonly credentials: boolean;
    readonly rejectInvalidOrigin: boolean;
  } | null;
  readonly rateLimit: { readonly max: number; readonly timeWindowMs: number } | null;
  readonly helmet: boolean;
  readonly multipart: Readonly<Record<"fileSize" | "files" | "fields" | "parts" | "fieldSize" | "fieldNameSize", number>> & {
    readonly throwFileSizeLimit: boolean;
  } | null;
  readonly jwt: { readonly secretEnv: string } | null;
  readonly openapiExport: { readonly artifact: string; readonly entry?: ServerRuntimeEntry } | null;
  readonly openapiPublication: { readonly route: string } | null;
}

export interface FastifyArchitectureConfig {
  readonly version: 1; readonly registration: "explicit" | "autoload";
  readonly options: FastifyRuntimeOptions;
  readonly entry: { readonly file: string; readonly export: string };
  readonly modules: Readonly<Record<string, string>>;
  readonly autoloadEntries: readonly string[];
  readonly routeCoverage?: { readonly paths: readonly string[] };
  readonly openapi?: {
    readonly file: string;
    readonly prefix: string;
    readonly operations: readonly (Pick<FastifyArchitectureConfig["routes"][number], "url" | "file" | "kind"> & {
      readonly method: Exclude<FastifyArchitectureConfig["routes"][number]["method"], "ALL">;
    })[];
  };
  readonly routes: readonly {
    readonly file: string; readonly kind: "technical" | "business";
    readonly method: "GET" | "HEAD" | "POST" | "PUT" | "DELETE" | "OPTIONS" | "PATCH" | "TRACE" | "ALL";
    readonly url: string; readonly body: boolean; readonly query: boolean;
    readonly success: readonly { readonly status: number; readonly contentType: string | null }[];
    readonly errors: readonly { readonly status: number; readonly contentType: string | null }[];
  }[];
}

export interface ServerTestingConfig {
  readonly runner: "node-test"; readonly environment: "node"; readonly files: readonly string[];
}

export type RepositoryOwner =
  | { readonly kind: "repository" }
  | { readonly kind: "application"; readonly applicationId: string; readonly workspaceId: string }
  | { readonly kind: "business-unit"; readonly applicationId: string; readonly unitId: string; readonly workspaceId: string }
  | { readonly kind: "package"; readonly packageId: string; readonly workspaceId: string; readonly feature?: string }
  | { readonly kind: "technical"; readonly technicalId: string; readonly workspaceId: string };

export type RepositoryScope = { readonly kind: "repository" }
  | { readonly kind: "application"; readonly applicationId: string }
  | { readonly kind: "business-unit"; readonly applicationId: string; readonly unitId: string }
  | { readonly kind: "package"; readonly packageId: string; readonly feature?: string }
  | { readonly kind: "technical"; readonly technicalId: string };

export interface RepositoryWorkspace {
  readonly root: string;
  readonly manifest: string | null;
  readonly toolingEntries?: readonly string[];
}

export interface RepositoryApplication {
  readonly workspaceId: string;
  readonly profile: { readonly id: "react-client" | "node-server"; readonly version: 1 };
  readonly units: readonly string[];
  readonly architecture: ExplicitArchitecture | ServerArchitectureConfig | null;
  readonly namedExports?: boolean;
  readonly transport?: { readonly api: string; readonly mode: "proxy" | "cors" };
  readonly testing: Required<ClientTestingOptions> | ServerTestingConfig | null;
  readonly scaffolding: Readonly<Record<string, unknown>> | null;
  readonly rules: Readonly<Record<string, unknown>>;
}

export type PackageCapability = "browser" | "node" | "tooling";

export interface PackageContract {
  readonly kind: "contracts" | "pure" | "browser" | "node" | "tooling";
  readonly distribution: "source" | "publishable";
  readonly entries: Readonly<Record<string, {
    readonly source: string;
    readonly capabilities: readonly PackageCapability[];
    readonly kind: "runtime" | "types" | "asset" | "test-support" | "tooling";
  }>>;
}

export interface RepositoryPackage {
  readonly workspaceId: string;
  readonly name: string;
  readonly capabilities: readonly ("browser" | "node" | "tooling")[];
  readonly contract?: PackageContract;
  readonly scaffolding?: { readonly examples: boolean };
  readonly policy: {
    readonly enabled: boolean; readonly layout: "flat" | "layered" | "feature-layered" | "auto";
    readonly layers: Readonly<Record<"domain" | "application" | "infrastructure" | "ui" | "composition", string>>;
    readonly sourceEntrypoints: readonly string[]; readonly allowedDependencies: readonly string[] | null;
    readonly enforcePublicImports: boolean;
    readonly portsAndAdapters?: boolean; readonly portsAndAdaptersLayout?: "flat" | "directional" | null;
    readonly sourceLint?: boolean; readonly typedSwitchExhaustiveness?: true | null;
    readonly facade?: { readonly explicitExports: boolean; readonly stableNames: boolean; readonly directEntries: boolean } | null;
    readonly portable?: PortableArchitecture | null;
    readonly sharedLayers?: { readonly shared: string | null; readonly ui: string | null;
      readonly transport: string | null; readonly composition: string | null } | null;
    readonly features?: Readonly<Record<string, {
      readonly publicEntries?: readonly string[]; readonly typedSwitchExhaustiveness?: true | null;
      readonly portsAndAdapters: boolean; readonly portsAndAdaptersLayout: "flat" | "directional" | null;
      readonly portable?: PortableArchitecture | null;
    }>>;
  };
}

export interface ExternalPackageContract {
  /** Exact installed version; metadata for another version does not establish evidence. */
  readonly version: string;
  readonly entries: Readonly<Record<string, {
    readonly capabilities: readonly PackageCapability[];
    readonly kind: "runtime" | "types" | "asset" | "test-support" | "tooling";
  }>>;
}

export interface RepositorySystemConfig {
  readonly version: 1;
  readonly contracts: Readonly<Record<string, { readonly owner: string; readonly publicEntry: string; readonly version: string;
    readonly schemas: Readonly<Record<string, { readonly export: string; readonly source: string }>> }>>;
  readonly operations: Readonly<Record<string, { readonly owner: string; readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "OPTIONS" | "HEAD";
    readonly path: string; readonly source: string; readonly routeExport: string;
    readonly contract: { readonly id: string; readonly responseStatuses: readonly number[];
      readonly schemas: Partial<Readonly<Record<"body" | "response", string>>> } }>>;
  readonly consumers: Readonly<Record<string, { readonly owner: string; readonly ownerKind?: "package"; readonly contract: string; readonly publicEntry: string; readonly version: string }>>;
  readonly artifacts: Readonly<Record<string, { readonly owner: { readonly kind: "application" | "package"; readonly id: string };
    readonly path: string; readonly sources: readonly string[]; readonly sourceFingerprint: string }>>;
  readonly environment: { readonly keys: Readonly<Record<string, { readonly classification: "public" | "private" | "secret";
    readonly browserExports: readonly string[]; readonly browserUses: readonly string[] }>> };
  readonly authentication: { readonly applications: Readonly<Record<string, { readonly active: boolean }>>;
    readonly routes: Readonly<Record<string, { readonly access: "public" | "authenticated" | "role-based" }>> };
}

export interface RepositoryToolingConfig extends Readonly<Record<string, unknown>> {
  /** Opts into repository `.gitignore` rules for automatic discovery; omitted legacy declarations mean true. */
  readonly respectGitignore?: boolean;
  /** Explicit review decisions for matching computed dynamic loader calls. */
  readonly reviewedDynamicLoads?: readonly {
    /** Exact canonical repository-relative JavaScript or TypeScript source file path. */
    readonly path: string;
    /** One-based source line where this dynamic loader call begins. */
    readonly line: number;
    /** One-based source column where this dynamic loader call begins. */
    readonly column: number;
    /** Exact source text of the dynamic import or require call. */
    readonly code: string;
    readonly reason: string;
  }[];
}

export interface RepositoryModelConfig {
  readonly catalogVersion: 1;
  readonly workspaces: Readonly<Record<string, RepositoryWorkspace>>;
  readonly applications: Readonly<Record<string, RepositoryApplication>>;
  readonly packages: Readonly<Record<string, RepositoryPackage>>;
  readonly technical?: Readonly<Record<string, { readonly workspaceId: string; readonly language: string; readonly reason: string }>>;
  readonly testingSystem?: TestingSystemDeclaration;
  readonly unmanaged: Readonly<Record<string, { readonly workspaceId: string; readonly reason: string }>>;
  /** Explicit repository-relative executor inputs; they do not assign architecture owners. */
  readonly tooling: RepositoryToolingConfig;
  readonly system?: RepositorySystemConfig;
  readonly externalPackages?: Readonly<Record<string, ExternalPackageContract>>;
}

export interface RepositoryBusinessUnit {
  readonly id: string; readonly kind: "feature" | "module"; readonly path: string; readonly owner: RepositoryOwner;
}

export interface ResolvedRepositoryApplication extends Omit<RepositoryApplication, "units"> {
  readonly id: string; readonly root: string; readonly owner: RepositoryOwner;
  readonly paths: Readonly<Record<"source" | "units" | "tests", string> & Partial<Record<"shared" | "bootstrap" | "assembly" | "plugins", string>>>;
  readonly support: "architecture" | "contract-only";
  readonly unitKind: "feature" | "module";
  readonly roles: Readonly<Record<string, string>>;
  readonly units: readonly RepositoryBusinessUnit[];
}

export interface RepositoryModel {
  readonly apiVersion: "monoatlas.repository-model/v1";
  readonly catalogVersion: 1; readonly fingerprint: string;
  readonly workspaces: RepositoryModelConfig["workspaces"];
  readonly applications: readonly ResolvedRepositoryApplication[];
  readonly packages: readonly (RepositoryPackage & { readonly observedRoles?: Readonly<Record<string, string>>; readonly id: string; readonly root: string; readonly owner: RepositoryOwner })[];
  readonly technical: readonly { readonly id: string; readonly workspaceId: string; readonly root: string; readonly language: string; readonly reason: string; readonly owner: RepositoryOwner }[];
  readonly testingSystem?: RepositoryModelConfig["testingSystem"];
  readonly unmanaged: readonly { readonly id: string; readonly workspaceId: string; readonly root: string; readonly reason: string }[];
  readonly tooling: RepositoryModelConfig["tooling"];
  readonly system?: RepositorySystemConfig;
  readonly externalPackages?: RepositoryModelConfig["externalPackages"];
  readonly analysis: { readonly status: "not-run" };
}

export interface RepositoryRuleApplication {
  readonly importSource?: { readonly sourceType: string; readonly policies: readonly ImportBoundaryPolicy[] };
  readonly id: string; readonly ruleId: string; readonly applicability: string;
  readonly repositoryOwner: RepositoryOwner; readonly repositoryScope: RepositoryScope;
  readonly target: { readonly id: string; readonly owner: string; readonly module?: string; readonly paths: readonly string[] };
  readonly controls: { readonly enabled: boolean; readonly severity: string; readonly exceptions: readonly string[]; readonly options: Readonly<Record<string, unknown>> };
  readonly execution: { readonly status: "not-run" };
}

export interface OwnerArchitectureChoice {
  readonly kind: "extension" | "decision" | "preset";
  readonly id: string;
  readonly value: unknown;
  readonly enabled?: boolean;
  readonly active?: boolean;
  readonly blockedBy?: readonly string[];
  readonly edit?: { readonly logicalKeys: readonly string[]; readonly file: string | null; readonly keys: readonly (string | number)[] };
  readonly owner: RepositoryOwner;
  /** Canonical path in the owner architecture declaration. */
  readonly path: string;
  /** Actual source path is retained for legacy profile configuration input. */
  readonly source: { readonly kind: "repository-configuration"; readonly path: string; readonly declared: boolean;
    readonly level?: ArchitectureChoiceLevel; readonly file?: string | null; readonly keys?: readonly (string | number)[];
    readonly preset?: { readonly id: string; readonly version: number };
  };
}

export interface OwnerArchitectureChoiceProjection {
  readonly apiVersion: "monoatlas.owner-architecture-choices/v1";
  readonly owner: RepositoryOwner;
  readonly choices: readonly OwnerArchitectureChoice[];
}

export type OwnerHttpRuntimeOptionId = "cors" | "rate-limit" | "helmet" | "multipart" | "jwt" | "openapi-export" | "openapi-publication";

export interface OwnerHttpRuntimeOptionDefinition {
  readonly id: OwnerHttpRuntimeOptionId;
  readonly path: string;
  readonly label: string;
  readonly description: string;
  readonly schema: ArchitectureJsonSchema;
  readonly suggested: unknown;
  readonly package?: string;
  readonly requires?: readonly OwnerHttpRuntimeOptionId[];
  readonly ruleIds: readonly string[];
  readonly checks: readonly { readonly rule: string; readonly parameters: readonly string[]; readonly when?: Readonly<Record<string, true>> }[];
  readonly support: { readonly generation: "managed" | "manual"; readonly planning: "managed" | "manual"; readonly evidence: "static" | "manual" };
}

export interface OwnerHttpRuntimeOptionsDefinition {
  readonly version: 1; readonly module: "http"; readonly scope: "application";
  readonly options: Readonly<Record<OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionDefinition>>;
}

export interface RepositoryModelReference extends Omit<RepositoryModel, "applications" | "system"> {
  readonly ownerConfigurationVersion?: 4;
  readonly uiContracts?: readonly StyleIntegrityContract[];
  readonly system?: RepositorySystemConfig & { readonly ruleApplications: readonly RepositoryRuleApplication[] };
  readonly packages: readonly (RepositoryModel["packages"][number] & { readonly ownerChoices: OwnerArchitectureChoiceProjection; readonly ruleApplications: readonly RepositoryRuleApplication[] })[];
  readonly applications: readonly (ResolvedRepositoryApplication & {
    readonly references: readonly DecisionReferenceArchitecture[];
    readonly policy: ArchitecturePolicyModel | null;
    readonly ruleApplications: readonly RepositoryRuleApplication[];
    readonly ownerChoices: OwnerArchitectureChoiceProjection;
    readonly server?: RepositoryServerArchitectureReference;
  })[];
}

export interface RepositoryServerArchitectureReference {
  readonly profile: "module-layered"; readonly version: 1;
  readonly architecture: ServerArchitectureConfig;
  readonly roles: ServerArchitectureConfig["layers"];
  readonly activations: readonly { readonly ruleId: string; readonly paths: readonly string[]; readonly activation: string;
    readonly repositoryOwner: RepositoryOwner; readonly repositoryScope: RepositoryScope }[];
  readonly requirements: readonly RepositoryRuleApplication[];
  readonly effects: readonly ServerArchitectureEffect[];
}

export interface ServerArchitectureEffect {
  readonly id: string; readonly definitionId: string; readonly ruleId: string; readonly ruleApplicationId: string;
  readonly owner: RepositoryOwner; readonly scope: RepositoryScope; readonly module: string;
  readonly affects: readonly string[]; readonly paths: readonly string[];
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly origins: readonly Readonly<Record<string, unknown>>[];
  readonly checks: readonly { readonly rule: string }[]; readonly activation: string;
  readonly execution: { readonly status: "not-run" };
}

export interface ServerArchitectureOptions {
  readonly apiVersion: "monoatlas.server-architecture-options/v1";
  readonly decisions: readonly { readonly id: "ports-and-adapters" | "ports-and-adapters-layout" | "http" | "schedule" | "workers"; readonly label: string; readonly description: string;
    readonly module: string; readonly scope: "business-unit" | "application"; readonly current: { readonly value: boolean | "flat" | "directional" | null; readonly source: "architecture" };
    readonly affects: readonly string[]; readonly options: readonly { readonly value: boolean | "flat" | "directional"; readonly available: boolean;
      readonly reasons: readonly { readonly code: string; readonly message: string }[] }[] }[];
  readonly options: {
    readonly scope: RepositoryScope;
    readonly httpRuntime?: {
      readonly definition: OwnerHttpRuntimeOptionsDefinition;
      readonly current: Readonly<Record<OwnerHttpRuntimeOptionId, unknown>> | null;
      readonly source: "application-declaration" | "http-inactive";
    };
    readonly choices: readonly { readonly id: "ports-and-adapters" | "ports-and-adapters-layout" | "http" | "schedule" | "workers"; readonly label: string; readonly description: string;
      readonly current: boolean | "flat" | "directional" | null; readonly source: "architecture";
      readonly options: readonly { readonly value: boolean | "flat" | "directional"; readonly source: "architecture"; readonly description: string;
        readonly ruleApplications: readonly Pick<RepositoryRuleApplication, "id" | "ruleId" | "controls" | "applicability">[] }[] }[];
  };
  readonly context: { readonly path: string; readonly role: string | null; readonly module: string | null };
  readonly controls: readonly RepositoryRuleApplication[];
}

export interface PackageArchitectureOptions {
  readonly apiVersion: "monoatlas.package-architecture-options/v1";
  readonly decisions: readonly (Omit<ServerArchitectureOptions["decisions"][number], "scope" | "id"> & {
    readonly scope: "package"; readonly id: "ports-and-adapters" | "ports-and-adapters-layout";
  })[];
  readonly options: {
    readonly scope: Extract<RepositoryScope, { readonly kind: "package" }>;
    readonly choices: readonly (Omit<ServerArchitectureOptions["options"]["choices"][number], "id"> & {
      readonly id: "ports-and-adapters" | "ports-and-adapters-layout";
    })[];
  };
  readonly context: ServerArchitectureOptions["context"];
  readonly controls: readonly RepositoryRuleApplication[];
}

export interface RepositoryLocation {
  readonly status: "declared" | "contract-only" | "repository" | "unmanaged";
  readonly owner: RepositoryOwner | null; readonly scope: RepositoryScope;
  readonly applicationId: string | null; readonly packageId: string | null; readonly unitId: string | null;
  readonly role: string | null; readonly path: string;
  readonly workspaceId?: string; readonly reason?: string; readonly technicalId?: string;
}

export interface RepositoryModelInspection extends RepositoryLocation {
  readonly uiContracts?: readonly StyleIntegrityContract[];
  readonly guideRole?: string | null;
  readonly apiVersion: "monoatlas.repository-path-inspection/v1";
  readonly fingerprint: string; readonly boundaryPath: string;
  readonly profile: RepositoryApplication["profile"] | null;
  readonly node: ArchitectureReferenceNode | ServerInspectionNode
    | Omit<ArchitectureReferenceNode, "contentKind" | "coverage" | "required"> | null;
  readonly module: string | null;
  readonly context: ArchitectureNodeInspection | null; readonly options: ArchitectureOptions | ServerArchitectureOptions | PackageArchitectureOptions | null;
  readonly portableOptions?: PortableArchitectureOptions | null;
  readonly ruleApplications: readonly RepositoryRuleApplication[];
  readonly ownerChoices: OwnerArchitectureChoiceProjection | null;
  readonly policy?: ArchitecturePolicyInspection | null;
  readonly portsAndAdapters?: PortAdapterGraph;
  readonly server?: RepositoryServerArchitectureReference;
  readonly package?: { readonly status: "declared" | "undeclared"; readonly enabled: boolean;
    readonly portsAndAdapters: boolean; readonly portsAndAdaptersLayout: "flat" | "directional" | null;
    readonly capabilities: readonly PackageCapability[]; readonly contract: PackageContract | null;
    readonly layout: RepositoryPackage["policy"]["layout"]; readonly roles: Readonly<Record<string, string>>;
    readonly roleActivation: "unobserved" | "observed";
    readonly roleResolution: { readonly status: "disabled" | "resolved" | "unknown"; readonly layout: RepositoryPackage["policy"]["layout"];
      readonly roles: Readonly<Record<string, string>>; readonly observedRoles: readonly string[]; readonly reason: string };
    readonly analysis: { readonly status: "not-run" }; readonly coverage: null };
  readonly analysis: { readonly status: "not-run" }; readonly coverage: ControlCoverage | null;
}

export interface ServerInspectionNode {
  readonly id: string; readonly owner: string; readonly module: string | null; readonly path: string;
  readonly role: string | null; readonly kind: "directory" | "file"; readonly rules: readonly string[];
}

export interface RepositoryDesign {
  readonly apiVersion: "monoatlas.repository-design/v2"; readonly catalogVersion: 1;
  readonly fingerprint: string; readonly config: AuthoredRepositoryConfig;
}

export interface RepositoryDesignV3 {
  readonly apiVersion: "monoatlas.repository-design/v3"; readonly catalogVersion: 1;
  readonly fingerprint: string; readonly config: AuthoredRepositoryConfigV4;
}

export interface RepositoryModelIssue { readonly field: string; readonly code: string; readonly message: string; readonly hint?: string; readonly relatedFields?: readonly string[] }
