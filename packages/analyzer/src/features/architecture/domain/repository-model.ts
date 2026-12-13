import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { validateExplicitArchitecture } from "#src/features/architecture/domain/explicit-architecture.js";
import { validateExternalPackageContracts } from "#src/features/architecture/domain/external-package-contract.js";
import type { ArchitectureJsonSchema, ExplicitArchitecture, ClientTestingOptions, DecisionReferenceArchitecture, ArchitecturePolicyModel, ArchitectureNodeInspection, ArchitectureOptions, ArchitectureReferenceNode, ArchitecturePolicyInspection, ControlCoverage, PortAdapterGraph, ImportBoundaryPolicy } from "#src/features/architecture/domain/model.js";
import { authoredConfigurationPath, hasAuthoredArchitecture, migrateAuthoredRepositoryConfiguration, projectRepositoryArchitecture, validateAuthoredArchitecture } from "#src/features/architecture/domain/owner-architecture-config.js";
import type { AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.js";
import { resolvePackageRoles } from "#src/features/architecture/domain/package-contract.js";
import { layerPathForValidation, matchPackageLayer, packageFeatureAt, packageFeatureIssue, packageFeatureRoot, packageLayersOverlap } from "#src/features/architecture/domain/package-layers.js";
import { portableArchitectureIssue } from "#src/features/architecture/domain/portable-architecture.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.js";
import type { PortableArchitectureOptions } from "#src/features/architecture/domain/portable-options.js";
import catalog from "#src/features/architecture/domain/repository-model-catalog.json" with { type: "json" };
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import { type ValidatedTooling, validateRepositoryToolingValues } from "#src/features/architecture/domain/repository-tooling-validation.js";
import { seedDataFingerprint } from "#src/features/architecture/domain/seed-fingerprint.js";
import { validateServerArchitecture, resolveServerLocation } from "#src/features/architecture/domain/server-architecture.js";
import { validateRepositorySystemConfig } from "#src/features/architecture/domain/system-model.js";
import { validateTestingSystemConfig } from "#src/features/architecture/domain/testing-system.js";
import type { TestingSystemDeclaration } from "#src/features/architecture/domain/testing-system.js";

export interface ServerArchitectureConfig {
  readonly profile: "module-layered"; readonly version: 1;
  readonly directories: Readonly<Record<"source" | "units" | "tests" | "shared" | "bootstrap" | "assembly" | "plugins", string>>;
  readonly layers: Readonly<Record<"domain" | "application" | "infrastructure" | "composition" | "presentation", string>>;
  readonly modules: Readonly<Record<string, { readonly portsAndAdapters: boolean;
    readonly portsAndAdaptersLayout?: "flat" | "directional"; readonly storage?: "memory" | "postgres";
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
    readonly enforcePublicImports: boolean; readonly typeLocality: boolean;
    readonly portsAndAdapters?: boolean; readonly portsAndAdaptersLayout?: "flat" | "directional" | null;
    readonly sourceLint?: boolean;
    readonly facade?: { readonly explicitExports: boolean; readonly stableNames: boolean; readonly directEntries: boolean } | null;
    readonly publicProducts?: readonly { readonly path: string; readonly symbol: string }[] | null;
    readonly portable?: PortableArchitecture | null;
    readonly sharedLayers?: { readonly shared: string | null; readonly ui: string | null;
      readonly transport: string | null; readonly composition: string | null } | null;
    readonly features?: Readonly<Record<string, {
      readonly publicEntries?: readonly string[];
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
  readonly owner: RepositoryOwner;
  /** Canonical path in the owner architecture declaration. */
  readonly path: string;
  /** Actual source path is retained for legacy profile configuration input. */
  readonly source: { readonly kind: "repository-configuration"; readonly path: string; readonly declared: boolean };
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
export interface RepositoryModelIssue { readonly field: string; readonly code: string; readonly message: string; readonly hint?: string; readonly relatedFields?: readonly string[] }

type RepositoryCatalog = { readonly version: 1; readonly profiles: Readonly<Record<string, { readonly version: 1; readonly label: string; readonly support: "architecture" | "contract-only"; readonly unitKind: "feature" | "module"; readonly directories: Readonly<Record<string, string>>; readonly roles: Readonly<Record<string, string>> }>> };
export const repositoryModelCatalog = catalog as RepositoryCatalog;
const inside = (parent: string, child: string) => parent === "." || parent === child || child.startsWith(`${parent}/`);
const workspacePath = (root: string, relative: string) => root === "." ? relative : `${root}/${relative}`;
const repositoryPath = (value: unknown): value is string => value === "." || typeof value === "string" && value.length > 0 && !/[\\:*?{}\u005B\u005D]/.test(value) && value.split("/").every((part) => part && part !== "." && part !== "..");
const normalizedPath = (value: unknown) => repositoryPath(value) && value !== "." &&
  value.split("/").every((part) => part && part !== "." && part !== ".." && !part.startsWith(".") && !["node_modules", "dist", "coverage"].includes(part));

function isRepositoryMetadataWorkspace(config: RepositoryModelConfig, id: string, workspace: RepositoryWorkspace) {
  if (workspace.root !== ".monoatlas" || workspace.manifest !== ".monoatlas/package.json") return false;
  const owners = (["applications", "packages", "technical", "unmanaged"] as const).flatMap((kind) =>
    Object.values<{ workspaceId: string }>(config[kind] ?? {}).filter((entry) => entry.workspaceId === id).map(() => kind));
  return owners.length === 1 && owners[0] === "unmanaged";
}

export class RepositoryModelError extends TypeError {
  readonly issues: readonly RepositoryModelIssue[];
  constructor(issues: readonly RepositoryModelIssue[]) {
    super(`Invalid repository model:\n${issues.map(({ field, message }) => `- ${field}: ${message}`).join("\n")}`);
    this.name = "RepositoryModelError";
    this.issues = issues;
  }
}

function missingClientProfile(field: string): RepositoryModelIssue {
  return { field, code: "missing-profile", message: "React client must explicitly declare its complete feature-layered architecture.",
    hint: "Declare the complete architecture contract for this client.", relatedFields: [] };
}

export function validateRepositoryModelConfig(config: unknown): readonly RepositoryModelIssue[] {
  if (!hasAuthoredArchitecture(config)) return validateProfileConfig(config);
  const issues = validateAuthoredArchitecture(config);
  if (issues.length) {
    // The base and conditional schemas both require an object at this path.
    const missing = new Set(Object.entries(config.applications ?? {})
      .filter(([, app]) => app?.profile?.id === "react-client" && app.architecture === null)
      .map(([id]) => `applications.${id}.architecture`));
    return [...issues.filter(({ field }) => !missing.has(field)), ...Array.from(missing, missingClientProfile)];
  }
  return validateProfileConfig(projectRepositoryArchitecture(migrateAuthoredRepositoryConfiguration(config))).map(({ field, relatedFields, ...issue }) => ({
    ...issue, field: authoredConfigurationPath(field.split(".")).join("."),
    ...(relatedFields === undefined ? {} : { relatedFields: relatedFields.map((related) => authoredConfigurationPath(related.split(".")).join(".")) }),
  }));
}

/** Validate public configuration before supplying its isolated profile projections to a consumer. */
export function readRepositoryConfiguration(config: unknown): RepositoryModelConfig {
  const issues = validateRepositoryModelConfig(config);
  if (issues.length) throw new RepositoryModelError(issues);
  return structuredClone(hasAuthoredArchitecture(config)
    ? projectRepositoryArchitecture(migrateAuthoredRepositoryConfiguration(config)) : config as RepositoryModelConfig);
}

/** Pure validation. No defaults, discovery, filesystem access or writes. */
function validateProfileConfig(input: unknown): readonly RepositoryModelIssue[] {
  const structuralIssues = validateDeclarations(repositoryModelConfigSchema, input);
  if (structuralIssues.length) return structuralIssues;
  const config = input as RepositoryModelConfig & { tooling: ValidatedTooling };
  const issues: RepositoryModelIssue[] = [];
  const issue = (field: string, code: string, message: string, relatedFields: string[] = []) => issues.push({ field, code, message, relatedFields,
    hint: "Correct the declarations at their owning workspace/application; configuration readers never infer or rewrite them." });
  const workspaces = Object.entries(config.workspaces);
  for (const [id, workspace] of workspaces) {
    const metadataWorkspace = isRepositoryMetadataWorkspace(config, id, workspace);
    if (workspace.root !== "." && !normalizedPath(workspace.root) && !metadataWorkspace) issue(`workspaces.${id}.root`, "invalid-path", "Use a normalized repository-relative workspace directory or . for an explicitly owned root workspace.");
    const technical = Object.values(config.technical ?? {}).some((entry) => entry.workspaceId === id);
    if (technical ? workspace.manifest !== null : (!normalizedPath(workspace.manifest) && !metadataWorkspace) || workspace.manifest !== workspacePath(workspace.root, "package.json")) {
      issue(`workspaces.${id}.manifest`, "invalid-manifest", technical
        ? "A technical owner must declare manifest: null; its native toolchain does not require an npm manifest."
        : "The workspace manifest must be package.json directly inside its declared root.");
    }
    for (const [index, entry] of (workspace.toolingEntries ?? []).entries()) {
      const field = `workspaces.${id}.toolingEntries.${index}`;
      if (!normalizedPath(entry) || !/\.(?:[cm]?[jt]s|[jt]sx)$/.test(entry) || /\.d\.[cm]?ts$/.test(entry)) {
        issue(field, "invalid-path", "Declare a concrete workspace-relative JavaScript or TypeScript tooling source file.");
        continue;
      }
      const file = workspacePath(workspace.root, entry);
      const nested = workspaces.find(([, other]) => other.root !== workspace.root &&
        inside(workspace.root, other.root) && inside(other.root, file));
      if (nested) issue(field, "tooling-entry-owner-mismatch", "Declare tooling entries in their owning workspace.", [`workspaces.${nested[0]}.root`]);
    }
  }
  for (let index = 0; index < workspaces.length; index += 1) for (const [otherId, other] of workspaces.slice(index + 1)) {
    const [id, workspace] = workspaces[index];
    if (workspace.root.toLocaleLowerCase("en-US") === other.root.toLocaleLowerCase("en-US")) issue(`workspaces.${id}.root`, "overlapping-roots", `Workspace roots conflict: ${workspace.root} and ${other.root}.`, [`workspaces.${otherId}.root`]);
    if (workspace.manifest !== null && workspace.manifest === other.manifest) issue(`workspaces.${id}.manifest`, "duplicate-manifest", `Manifest is already declared by workspace ${otherId}.`, [`workspaces.${otherId}.manifest`]);
  }
  const assignments = new Map<string, string>();
  for (const kind of ["applications", "packages", "technical", "unmanaged"] as const) for (const [id, entry] of Object.entries<{ workspaceId: string }>(config[kind] ?? {})) {
    const field = `${kind}.${id}.workspaceId`;
    if (!Object.hasOwn(config.workspaces, entry.workspaceId)) issue(field, "unknown-workspace", `Unknown workspace ${entry.workspaceId}.`);
    if (assignments.has(entry.workspaceId)) issue(field, "duplicate-owner", `Workspace ${entry.workspaceId} has more than one owner.`, [assignments.get(entry.workspaceId)!]);
    assignments.set(entry.workspaceId, field);
  }
  for (const [id] of workspaces) if (!assignments.has(id)) issue(`workspaces.${id}`, "unassigned-workspace", "Assign this workspace to an application, package, technical owner, or an explicit unmanaged declaration.");
  for (const [id, app] of Object.entries(config.applications)) {
    const field = `applications.${id}`;
    if (app.transport) {
      const { api, mode } = app.transport;
      const apiArchitecture = config.applications[api]?.architecture;
      const apiHttp = apiArchitecture?.profile === "module-layered" ? apiArchitecture.fastify : undefined;
      if (app.profile.id !== "react-client") issue(`${field}.transport`, "invalid-transport-owner", "Client transport belongs to a react-client application.");
      else if (config.applications[api]?.profile.id !== "node-server" || !apiHttp) {
        issue(`${field}.transport.api`, "transport-http-required", "Choose a node-server application with HTTP enabled.", [`applications.${api}.architecture.fastify`]);
      } else if (mode === "cors" && !apiHttp.options.cors) {
        issue(`${field}.transport.mode`, "transport-cors-required", "Enable CORS on the selected API to use direct client transport.", [`applications.${api}.architecture.fastify.options.cors`]);
      }
    }
    if (app.profile.id === "node-server") {
      issues.push(...validateServerArchitecture(app.architecture as ServerArchitectureConfig, app.units).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
      const server = app.architecture as ServerArchitectureConfig | null;
      const { fastify, logging, schedule, workers } = server ?? {};
      const runtimeEntries = [fastify?.entry?.file, logging?.bootstrap, schedule?.bootstrap?.file, workers?.bootstrap?.file];
      const toolingEntries = config.workspaces[app.workspaceId]?.toolingEntries ?? [];
      for (const [index, entry] of toolingEntries.entries()) if (runtimeEntries.includes(entry)) {
        issue(`workspaces.${app.workspaceId}.toolingEntries.${index}`, "runtime-tooling-entry",
          "A runtime entry declared by the application cannot also be declared as tooling-only.");
      }
      if (app.testing !== null && (app.testing.runner !== "node-test" || app.testing.environment !== "node")) {
        issue(`${field}.testing`, "incompatible-testing", "Server testing requires an explicit node-test runner and Node environment.");
      }
      if (app.testing?.runner === "node-test") for (const [index, pattern] of app.testing.files.entries()) {
        if (!server?.directories?.tests || !pattern.startsWith(`${server.directories.tests}/`) || /[\\:]/.test(pattern) ||
            pattern.split("/").some((part) => !part || part === "." || part === "..")) {
          issue(`${field}.testing.files.${index}`, "invalid-test-path", "Server test patterns must stay under the declared application test root.");
        }
      }
      if (app.scaffolding !== null) issue(`${field}.scaffolding`, "inactive-declaration", "Server generation is represented by the complete server seed design; scaffolding remains null.");
      const jwtKey = server?.fastify?.options.jwt?.secretEnv;
      const key = jwtKey && config.system?.environment.keys[jwtKey];
      if (key && key.classification !== "secret") {
        issue(`${field}.architecture.fastify.options.jwt.secretEnv`, "jwt-secret-classification",
          "Choose an environment key classified as secret.", [`system.environment.keys.${jwtKey}.classification`]);
      }
    } else {
      if (app.testing?.runner === "node-test") issue(`${field}.testing`, "incompatible-testing", "React client requires the client testing contract.");
      if (app.architecture === null) issues.push(missingClientProfile(`${field}.architecture`));
      else if (app.architecture.profile !== "feature-layered") issue(`${field}.architecture.profile`, "incompatible-profile", "React client requires the feature-layered profile.");
      else {
        issues.push(...validateExplicitArchitecture(app.architecture, { featureNames: app.units }).map((entry) => ({ ...entry, field: `${field}.${entry.field}` })));
        for (const name of Object.keys(app.architecture.features)) if (!app.units.includes(name)) issue(`${field}.architecture.features.${name}`, "unknown-unit", "Architecture choices must belong to a declared business unit in this application.");
      }
    }
  }
  const names = new Map<string, string>();
  for (const [id, pkg] of Object.entries(config.packages)) {
    const field = `packages.${id}`;
    if (names.has(pkg.name)) issue(`${field}.name`, "duplicate-package-name", `Package name ${pkg.name} is already declared.`, [names.get(pkg.name)!]);
    names.set(pkg.name, `${field}.name`);
    const featureIssue = packageFeatureIssue(pkg.policy);
    if (featureIssue) issue(`${field}.policy.features`, "invalid-package-features", featureIssue);
    if (pkg.policy.portable) {
      const problem = portableArchitectureIssue(pkg.policy.portable, "package", pkg.policy.layout);
      if (problem) issue(`${field}.policy.portable`, "invalid-portable-architecture", problem);
      if (!pkg.policy.enabled) issue(`${field}.policy.portable`, "disabled-portable-scope",
        "Enable package policy before declaring portable architecture choices.");
      if (packageFeatureRoot(pkg.policy.layers)) issue(`${field}.policy.portable`, "conflicting-portable-scope",
        "Feature-layered packages must declare portable choices on each feature that owns the repeated layers.");
    }
    for (const [featureName, feature] of Object.entries(pkg.policy.features ?? {})) {
      if (!feature.portable) continue;
      if (!pkg.policy.enabled) issue(`${field}.policy.features.${featureName}.portable`, "disabled-portable-scope",
        "Enable package policy before declaring portable architecture choices.");
      if (!packageFeatureRoot(pkg.policy.layers)) issue(`${field}.policy.features.${featureName}.portable`, "conflicting-portable-scope",
        "Declare portable choices at package scope when the package has one shared layer set.");
      const problem = portableArchitectureIssue(feature.portable, "package", "feature-layered");
      if (problem) issue(`${field}.policy.features.${featureName}.portable`, "invalid-portable-architecture", problem);
    }
    const validateProducts = (products: RepositoryPackage["policy"]["publicProducts"], path: string) => {
      for (const [index, product] of (products ?? []).entries()) {
        if (!normalizedPath(product.path)) issue(`${path}.${index}.path`, "invalid-path", "Public product paths must remain inside their package workspace.");
        if (!/^(?:[$A-Z_a-z][$\w]*|default)$/.test(product.symbol)) issue(`${path}.${index}.symbol`, "invalid-export-name", "Use a named exported symbol or default.");
      }
    };
    validateProducts(pkg.policy.publicProducts, `${field}.policy.publicProducts`);
    const sharedLayers = pkg.policy.sharedLayers;
    if (sharedLayers) {
      const entries = Object.entries(sharedLayers).filter((entry): entry is [string, string] => typeof entry[1] === "string");
      for (const [role, path] of entries) {
        if (!normalizedPath(path)) issue(`${field}.policy.sharedLayers.${role}`, "invalid-path", "Shared layer paths must remain inside their package workspace.");
        for (const [otherRole, layerPath] of Object.entries(pkg.policy.layers)) {
          if (packageLayersOverlap(path, layerPath)) issue(`${field}.policy.sharedLayers.${role}`, "overlapping-roles",
            `Shared role ${role} overlaps package role ${otherRole}.`, [`${field}.policy.layers.${otherRole}`]);
        }
      }
      for (let index = 0; index < entries.length; index += 1) for (const [otherRole, otherPath] of entries.slice(index + 1)) {
        const [role, path] = entries[index];
        if (packageLayersOverlap(path, otherPath)) issue(`${field}.policy.sharedLayers.${role}`, "overlapping-roles",
          `Shared roles ${role} and ${otherRole} overlap.`, [`${field}.policy.sharedLayers.${otherRole}`]);
      }
    }
    const layers = Object.entries(pkg.policy.layers);
    for (const [role, path] of layers) if (!normalizedPath(layerPathForValidation(path, pkg.policy.layout))) issue(`${field}.policy.layers.${role}`, "invalid-path", "Layer paths must remain inside their package workspace.");
    for (let index = 0; index < layers.length; index += 1) for (const [otherRole, otherPath] of layers.slice(index + 1)) {
      const [role, path] = layers[index];
      if (packageLayersOverlap(path, otherPath)) issue(`${field}.policy.layers.${role}`, "overlapping-roles", `Package roles ${role} and ${otherRole} overlap.`, [`${field}.policy.layers.${otherRole}`]);
    }
    for (const [index, path] of pkg.policy.sourceEntrypoints.entries()) if (!normalizedPath(path)) issue(`${field}.policy.sourceEntrypoints.${index}`, "invalid-path", "Source entrypoints must remain inside their package workspace.");
    if (pkg.contract) {
      for (const [subpath, entry] of Object.entries(pkg.contract.entries)) {
        const entryField = `${field}.contract.entries.${subpath}`;
        if (subpath !== "." && (!subpath.startsWith("./") || !repositoryPath(subpath.slice(2)))) {
          issue(entryField, "invalid-subpath", "Use an exact public subpath such as . or ./browser, without traversal or wildcard segments.");
        }
        if (!normalizedPath(entry.source)) issue(`${entryField}.source`, "invalid-path", "Entry sources must stay inside their package workspace.");
        if (entry.capabilities.some((capability) => !pkg.capabilities.includes(capability))) {
          issue(`${entryField}.capabilities`, "undeclared-capability", "Entry capabilities must be included in the package capabilities.");
        }
        if (["contracts", "pure"].includes(pkg.contract.kind) && entry.kind === "runtime" &&
            (!entry.capabilities.includes("browser") || !entry.capabilities.includes("node"))) {
          issue(`${entryField}.capabilities`, "portable-entry-required", "Pure and contracts runtime entries must declare both browser and node hosts.");
        }
        if (entry.kind === "tooling" && !entry.capabilities.includes("tooling")) {
          issue(`${entryField}.capabilities`, "tooling-capability-required", "A tooling entry must explicitly declare the tooling capability.");
        }
        if (entry.kind === "runtime" && !entry.capabilities.some((capability) => ["browser", "node"].includes(capability))) {
          issue(`${entryField}.capabilities`, "runtime-host-required", "A runtime entry must declare browser or node; use the tooling entry kind for build-time code.");
        }
        if (entry.kind === "runtime" && config.workspaces[pkg.workspaceId]?.toolingEntries?.includes(entry.source)) {
          issue(`${entryField}.source`, "runtime-tooling-entry", "A public runtime entry cannot also be declared as tooling-only.");
        }
      }
    }
  }
  if (!["text", "json"].includes(config.tooling.tools.output.format)) issue("tooling.tools.output.format", "invalid-format", "Choose text or json.");
  for (const [field, value] of Object.entries(config.tooling.paths)) {
    if (value !== null && !repositoryPath(value)) issue(`tooling.paths.${field}`, "invalid-path", "Tool paths must stay inside the repository.");
  }
  const toolPaths = [
    ...config.tooling.typescript.projects.map((value, index) => [`typescript.projects.${index}`, value]),
    ["typescript.lintProject", config.tooling.typescript.lintProject],
    ...config.tooling.tools.typecheck.projects.map((value, index) => [`tools.typecheck.projects.${index}`, value]),
    ["tools.knip.config", config.tooling.tools.knip.config],
    ["tools.knip.directory", config.tooling.tools.knip.directory],
  ];
  for (const [field, value] of toolPaths) {
    if (value !== null && !repositoryPath(value)) issue(`tooling.${field}`, "invalid-path", "Executor inputs must be normalized paths inside this repository.");
  }
  issues.push(...validateExternalPackageContracts(config));
  issues.push(...validateRepositorySystemConfig(config));
  issues.push(...validateRepositoryToolingValues(config));
  if (config.testingSystem !== undefined) issues.push(...validateTestingSystemConfig(config.testingSystem, config));
  return issues;
}

/** Identity is independent of root; catalog module is never a business unit ID. */
export function resolveRepositoryModel(declaration: unknown): RepositoryModel {
  const input = readRepositoryConfiguration(declaration);
  // Preserve the effective source-lint choice and model fingerprint through a
  // legacy profile → authored configuration → resolved model round trip.
  const config = { ...input, packages: Object.fromEntries(Object.entries(input.packages).map(([id, pkg]) => [
    id, { ...pkg, policy: { ...pkg.policy, sourceLint: pkg.policy.sourceLint ?? pkg.policy.enabled } },
  ])) };
  const applications = Object.entries(config.applications).map(([applicationId, app]) => {
    const workspace = config.workspaces[app.workspaceId];
    const profile = repositoryModelCatalog.profiles[app.profile.id];
    const owner: RepositoryOwner = { kind: "application", applicationId, workspaceId: app.workspaceId };
    const directories = app.profile.id === "node-server" ? (app.architecture as ServerArchitectureConfig).directories : profile.directories;
    const paths = Object.fromEntries(Object.entries(directories).map(([key, path]) => [key, workspacePath(workspace.root, path)])) as ResolvedRepositoryApplication["paths"];
    return { ...structuredClone(app), id: applicationId, owner, root: workspace.root, paths,
      support: profile.support, unitKind: profile.unitKind,
      roles: structuredClone(app.architecture?.layers ?? profile.roles),
      units: app.units.map((unitId) => ({ id: unitId, kind: profile.unitKind, path: `${paths.units}/${unitId}`,
        owner: { kind: "business-unit" as const, applicationId, unitId, workspaceId: app.workspaceId } })) };
  });
  const packages = Object.entries(config.packages).map(([packageId, pkg]) => ({ ...structuredClone(pkg), id: packageId,
    root: config.workspaces[pkg.workspaceId].root, owner: { kind: "package" as const, packageId, workspaceId: pkg.workspaceId } }));
  const unmanaged = Object.entries(config.unmanaged).map(([id, value]) => ({ id, ...value, root: config.workspaces[value.workspaceId].root }));
  const technical = Object.entries(config.technical ?? {}).map(([id, value]) => ({ id, ...structuredClone(value),
    root: config.workspaces[value.workspaceId].root, owner: { kind: "technical" as const, technicalId: id, workspaceId: value.workspaceId } }));
  return { apiVersion: "monoatlas.repository-model/v1", catalogVersion: repositoryModelCatalog.version,
    fingerprint: seedDataFingerprint(config), workspaces: structuredClone(config.workspaces), applications, packages, technical, unmanaged,
    ...(config.testingSystem === undefined ? {} : { testingSystem: structuredClone(config.testingSystem) }),
    tooling: structuredClone(config.tooling), ...(config.system === undefined ? {} : { system: structuredClone(config.system) }),
    ...(config.externalPackages === undefined ? {} : { externalPackages: structuredClone(config.externalPackages) }),
    analysis: { status: "not-run" } };
}

/** A path outside declared boundaries stays unmanaged, regardless of its directory name. */
export function resolveRepositoryOwner(model: RepositoryModel, path: string): RepositoryLocation {
  if (model?.apiVersion !== "monoatlas.repository-model/v1") throw new RepositoryModelError([{ field: "apiVersion", code: "unsupported-version", message: "Expected monoatlas.repository-model/v1." }]);
  if (model.catalogVersion !== catalog.version) throw new RepositoryModelError([{ field: "catalogVersion", code: "unsupported-version", message: `Repository reports require catalogVersion ${catalog.version}.` }]);
  if (!repositoryPath(path)) throw new TypeError("Inspection path must be normalized and repository-relative.");
  const owningWorkspaceId = Object.entries(model.workspaces)
    .filter(([, workspace]) => inside(workspace.root, path))
    .sort(([, left], [, right]) => (right.root === "." ? 0 : right.root.length) - (left.root === "." ? 0 : left.root.length))[0]?.[0];
  for (const app of model.applications) if (app.workspaceId === owningWorkspaceId) {
    const unit = app.units.find((entry) => inside(entry.path, path));
    const role = app.profile.id === "node-server" ? resolveServerLocation(app as ResolvedRepositoryApplication & { architecture: ServerArchitectureConfig }, path).role :
      unit ? Object.entries(app.roles).find(([, directory]) => inside(`${unit.path}/${directory}`, path))?.[0] ?? null : null;
    return { status: app.support === "contract-only" ? "contract-only" : "declared", owner: unit?.owner ?? app.owner,
      scope: unit ? { kind: "business-unit", applicationId: app.id, unitId: unit.id } : { kind: "application", applicationId: app.id },
      applicationId: app.id, packageId: null, unitId: unit?.id ?? null, role, path: unit?.path ?? app.root };
  }
  for (const pkg of model.packages) if (pkg.workspaceId === owningWorkspaceId) {
    // auto requires observed directories in R2/R3; a file's name cannot establish a role.
    const relative = pkg.root === "." ? path : path.slice(pkg.root.length + 1);
    const role = matchPackageLayer(Object.entries(pkg.observedRoles ?? resolvePackageRoles(pkg)), relative)?.role ?? null;
    const feature = packageFeatureAt(pkg.policy, relative);
    const scope: RepositoryScope = { kind: "package", packageId: pkg.id, ...(feature ? { feature } : {}) };
    return { status: "declared", owner: pkg.owner, scope, applicationId: null, packageId: pkg.id, unitId: null, role,
      path: feature ? workspacePath(pkg.root, `${packageFeatureRoot(pkg.policy.layers)}/${feature}`) : pkg.root };
  }
  for (const entry of model.technical ?? []) if (entry.workspaceId === owningWorkspaceId) {
    return { status: "declared", owner: entry.owner, scope: { kind: "technical", technicalId: entry.id },
      applicationId: null, packageId: null, technicalId: entry.id, unitId: null, role: null, path: entry.root };
  }
  const unmanaged = model.unmanaged.find((entry) => entry.workspaceId === owningWorkspaceId);
  return { status: path === "." ? "repository" : "unmanaged", owner: path === "." ? { kind: "repository" } : null,
    scope: { kind: "repository" }, applicationId: null, packageId: null, unitId: null, role: null, path: unmanaged?.root ?? path,
    ...(unmanaged ? { workspaceId: unmanaged.workspaceId, reason: unmanaged.reason } : {}) };
}
