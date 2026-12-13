import { httpDecisionKeys } from "#src/features/architecture/domain/architecture-choice-ids.js";
import { validateDeclarations } from "#src/features/architecture/domain/declaration-validation.js";
import { authoredFastifyDeclaration, fastifyConfigSchema } from "#src/features/architecture/domain/fastify-config.js";
import { httpRuntimeOptionsSchema } from "#src/features/architecture/domain/http-runtime-options.js";
import type { ExplicitArchitecture, ExplicitArchitectureIssue } from "#src/features/architecture/domain/model.js";
import { repeatedPackageLayers } from "#src/features/architecture/domain/repository-config-schema.js";
import { repositoryModelConfigSchema } from "#src/features/architecture/domain/repository-model-schema.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, PackageContract, RepositoryApplication, RepositoryModelConfig, RepositoryPackage, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.js";
import { architectureConfigSchema } from "#src/features/architecture/domain/schema.js";
import { serverArchitectureSchema } from "#src/features/architecture/domain/server-architecture.js";


export interface AuthoredHttpArchitecture extends Omit<FastifyArchitectureConfig, "openapi" | "options"> {
  readonly engine: "fastify";
  readonly decisions: Omit<FastifyRuntimeOptions, "rateLimit" | "openapiExport" | "openapiPublication"> & {
    readonly "rate-limit": FastifyRuntimeOptions["rateLimit"];
    readonly "openapi-import": NonNullable<FastifyArchitectureConfig["openapi"]> | null;
    readonly "openapi-export": FastifyRuntimeOptions["openapiExport"];
    readonly "openapi-publication": FastifyRuntimeOptions["openapiPublication"];
  };
}

export interface AuthoredClientArchitecture extends Omit<ExplicitArchitecture, "decisions"> {
  readonly decisions: Readonly<Record<string, string | null | RepositoryApplication["transport"]>> & Pick<RepositoryApplication, "transport">;
}

export interface AuthoredServerArchitecture extends Omit<ServerArchitectureConfig, "directories" | "modules" | "fastify" | "logging" | "schedule" | "workers"> {
  readonly directories: Omit<ServerArchitectureConfig["directories"], "units"> & { readonly modules: string };
  readonly extensions: {
    readonly http: AuthoredHttpArchitecture | null;
    readonly logging: NonNullable<ServerArchitectureConfig["logging"]> | null;
    readonly schedule: NonNullable<ServerArchitectureConfig["schedule"]> | null;
    readonly workers: NonNullable<ServerArchitectureConfig["workers"]> | null;
  };
  readonly decisions: Readonly<Record<string, never>>;
  readonly modules: Readonly<Record<string, {
    readonly extensions: { readonly "ports-and-adapters": boolean };
    readonly decisions: { readonly storage?: "memory" | "postgres"; readonly "ports-and-adapters-layout"?: "flat" | "directional" };
  }>>;
}

export interface AuthoredPackageArchitecture {
  readonly features?: Readonly<Record<string, {
    readonly extensions: { readonly "ports-and-adapters": boolean };
    readonly decisions: { readonly "ports-and-adapters-layout": "flat" | "directional" | null; readonly "public-entries"?: readonly string[] };
  }>>;
  readonly extensions: {
    readonly "package-policy": boolean;
    readonly "public-imports": boolean;
    readonly "type-locality": boolean;
    readonly "ports-and-adapters"?: boolean;
  };
  readonly decisions: Pick<RepositoryPackage["policy"], "layout" | "layers"> & {
    readonly "source-entrypoints": readonly string[];
    readonly "allowed-dependencies": readonly string[] | null;
    readonly "ports-and-adapters-layout"?: "flat" | "directional" | null;
    readonly contract: PackageContract | null;
  };
}

export interface AuthoredRepositoryConfig extends Omit<RepositoryModelConfig, "applications" | "packages"> {
  readonly architectureVersion: 2;
  readonly applications: Readonly<Record<string, Omit<RepositoryApplication, "architecture" | "transport" | "units"> & {
    readonly architecture: AuthoredClientArchitecture | AuthoredServerArchitecture;
  }>>;
  readonly packages: Readonly<Record<string, Omit<RepositoryPackage, "policy" | "contract"> & { readonly architecture: AuthoredPackageArchitecture }>>;
}

type AuthoredApplication = AuthoredRepositoryConfig["applications"][string];
type ApplicationInput = Pick<RepositoryApplication, "profile" | "architecture" | "transport"> & Partial<RepositoryApplication>;
type AuthoredInput = Pick<AuthoredApplication, "profile" | "architecture"> & Partial<AuthoredApplication>;
type Keys = Readonly<Record<string, string>>;
const architectureVersion = 2;

// The same IDs identify authored choices, their schema and public inspection results.
export const serverExtensionKeys = Object.freeze({ http: "fastify", logging: "logging", schedule: "schedule", workers: "workers" });
export const packageExtensionKeys = Object.freeze({ "package-policy": "enabled", "public-imports": "enforcePublicImports", "type-locality": "typeLocality", "ports-and-adapters": "portsAndAdapters" });
export const packageDecisionKeys = Object.freeze({ layout: "layout", layers: "layers", "source-entrypoints": "sourceEntrypoints",
  "allowed-dependencies": "allowedDependencies", "ports-and-adapters-layout": "portsAndAdaptersLayout" });

const object = <T extends object>(properties: T, required: readonly string[] = Object.keys(properties)) =>
  ({ type: "object", additionalProperties: false, properties, required } as {
    type: string; additionalProperties: false; properties: T & Record<string, object>; required: readonly string[];
    if?: object; then?: object; else?: object; allOf?: object[];
  });
const nullable = (schema: unknown) => ({ anyOf: [schema, { type: "null" }] });
const select = <T extends object>(source: T, keys: readonly string[]) => Object.fromEntries(keys.map((key) => [key, source[key as keyof T]]));
const keyed = <T extends object>(source: T, keys: Keys) => Object.fromEntries(Object.entries(keys).map(([id, field]) => [id, source[field as keyof T]]));
const project = <T extends object, M extends Keys>(source: T, keys: M) =>
  Object.fromEntries(Object.entries(keys).map(([id, field]) => [field, source[id as keyof T]])) as {
    [K in keyof M as M[K]]: T[K & keyof T];
  };

const applications = repositoryModelConfigSchema.properties.applications;
const packages = repositoryModelConfigSchema.properties.packages;
const applicationProperties = applications.additionalProperties.properties;
const packageProperties = packages.additionalProperties.properties;
const serverProperties = serverArchitectureSchema.properties;
const clientProperties = architectureConfigSchema.properties;
const packagePolicy = packageProperties.policy.properties;
const layoutDecisionId = "ports-and-adapters-layout";

const clientFeaturePattern = clientProperties.features.patternProperties["^[a-zA-Z][a-zA-Z0-9_-]*$"];
const clientFeatures = {
  ...clientProperties.features,
  patternProperties: {
    ...clientProperties.features.patternProperties,
    "^[a-zA-Z][a-zA-Z0-9_-]*$": {
      ...clientFeaturePattern,
      properties: {
        ...clientFeaturePattern.properties,
        decisions: {
          ...clientFeaturePattern.properties.decisions,
          required: clientFeaturePattern.properties.decisions.required.filter((id: string) => id !== layoutDecisionId),
        },
      },
    },
  },
};

const httpFields = select(fastifyConfigSchema.properties, fastifyConfigSchema.required.filter((key: string) => key !== "options"));
const serverHttp = object({ ...httpFields, engine: { const: "fastify" }, decisions: object({
  ...keyed(httpRuntimeOptionsSchema.properties, httpDecisionKeys), "openapi-import": nullable(fastifyConfigSchema.properties.openapi),
}) });
serverHttp.properties.routeCoverage = fastifyConfigSchema.properties.routeCoverage;

const clientOwner = object({ ...select(clientProperties, ["profile", "version", "blueprint", "layers", "extensions"]),
  decisions: object({ ...clientProperties.decisions.properties, transport: applicationProperties.transport },
    clientProperties.decisions.required.filter((id: string) => id !== layoutDecisionId)),
  features: clientFeatures,
});

const serverUnit = object({ extensions: object({ "ports-and-adapters": serverProperties.modules.additionalProperties.properties.portsAndAdapters }),
  decisions: object({ storage: serverProperties.modules.additionalProperties.properties.storage,
    "ports-and-adapters-layout": serverProperties.modules.additionalProperties.properties.portsAndAdaptersLayout }, []) });
const { units: moduleDirectorySchema, ...serverDirectorySchemas } = serverProperties.directories.properties;
const serverOwner = object({ ...select(serverProperties, ["profile", "version", "layers", "entries"]),
  directories: object({ ...serverDirectorySchemas, modules: moduleDirectorySchema }),
  extensions: object({ ...Object.fromEntries(Object.entries(serverExtensionKeys).map(([id, field]) => [id, nullable(serverProperties[field])])),
    http: nullable(serverHttp) }),
  decisions: object({}), modules: { ...serverProperties.modules, additionalProperties: serverUnit },
});

const packageFeature = object({
  extensions: object({ "ports-and-adapters": packagePolicy.portsAndAdapters }),
  decisions: object({ [layoutDecisionId]: packagePolicy.portsAndAdaptersLayout,
    "public-entries": packagePolicy.features.additionalProperties.properties.publicEntries }, [layoutDecisionId]),
});
packageFeature.if = { properties: { extensions: { properties: { "ports-and-adapters": { const: true } } } } };
packageFeature.then = { properties: { decisions: { properties: { [layoutDecisionId]: { enum: ["flat", "directional"] } } } } };
packageFeature.else = { properties: { decisions: { properties: { [layoutDecisionId]: { type: "null" } } } } };
const packageOwner = object({
  features: { ...packagePolicy.features, additionalProperties: packageFeature },
  extensions: object(keyed(packagePolicy, packageExtensionKeys),
  Object.keys(packageExtensionKeys).filter((id: string) => id !== "ports-and-adapters")),
  decisions: object({ ...keyed(packagePolicy, packageDecisionKeys), contract: nullable(packageProperties.contract) },
    [...Object.keys(packageDecisionKeys).filter((id: string) => id !== "ports-and-adapters-layout"), "contract"]) }, ["extensions", "decisions"]);
packageOwner.allOf = [{
  if: { properties: { decisions: { properties: { layout: { const: "feature-layered" } }, required: ["layout"] } } },
  then: { required: ["features"], properties: { extensions: { properties: { "package-policy": { const: true } } },
    decisions: { properties: { layers: repeatedPackageLayers } }, features: { minProperties: 1 } } },
  else: { properties: { features: { additionalProperties: { properties: { decisions: { not: { required: ["public-entries"] } } } } } } },
}];
packageOwner.if = { properties: {
  extensions: { properties: { "ports-and-adapters": { const: true } }, required: ["ports-and-adapters"] },
}, required: ["extensions"] };
packageOwner.then = { properties: {
  extensions: { properties: { "package-policy": { const: true } } },
  decisions: { properties: { layout: { const: "layered" }, [layoutDecisionId]: { enum: ["flat", "directional"] } },
    required: [layoutDecisionId] },
} };
packageOwner.else = { properties: { decisions: { properties: { [layoutDecisionId]: { type: "null" } } } } };

export const ownerArchitectureSchemas = Object.freeze({ "react-client": clientOwner, "node-server": serverOwner, package: packageOwner });

const applicationSchema = {
  ...object({ ...select(applicationProperties, applications.additionalProperties.required.filter((key: string) => key !== "units")),
    architecture: { type: "object" } }),
  allOf: Object.entries({ "react-client": clientOwner, "node-server": serverOwner }).map(([id, architecture]) => ({
    if: { properties: { profile: { properties: { id: { const: id } } } } },
    then: { properties: { architecture } },
  })),
};

export const authoredRepositoryConfigSchema = {
  ...repositoryModelConfigSchema,
  required: [...repositoryModelConfigSchema.required, "architectureVersion"],
  properties: { ...repositoryModelConfigSchema.properties, architectureVersion: { const: architectureVersion },
    applications: { ...applications, additionalProperties: applicationSchema },
    packages: { ...packages, additionalProperties: object({ ...select(packageProperties, ["workspaceId", "name", "capabilities"]),
      architecture: packageOwner, scaffolding: packageProperties.scaffolding }, ["workspaceId", "name", "capabilities", "architecture"]) },
  },
};

export const hasAuthoredArchitecture = (config: unknown): config is AuthoredRepositoryConfig => config !== null && typeof config === "object" && Object.hasOwn(config, "architectureVersion");

export function authoredHttpArchitecture(config: FastifyArchitectureConfig): AuthoredHttpArchitecture {
  const { options, openapi, ...declaration } = authoredFastifyDeclaration(config);
  return { ...declaration, engine: "fastify", decisions: { ...keyed(options, httpDecisionKeys), "openapi-import": openapi ?? null } as AuthoredHttpArchitecture["decisions"] };
}

function omitField<T extends object, K extends keyof T>(input: T, key: K): Omit<T, K> {
  const result = { ...input };
  delete result[key];
  return result;
}

function projectHttpArchitecture(input: AuthoredHttpArchitecture): FastifyArchitectureConfig {
  const { decisions, ...declaration } = omitField(input, "engine");
  return { ...declaration, options: project(decisions, httpDecisionKeys),
    ...(decisions["openapi-import"] === null ? {} : { openapi: decisions["openapi-import"] }) };
}

function authoredApplication(input: RepositoryApplication): AuthoredApplication;
function authoredApplication(input: ApplicationInput): AuthoredInput;
function authoredApplication(input: ApplicationInput): AuthoredInput {
  const { architecture, transport, ...application } = omitField(input, "units");
  if (application.profile.id === "react-client") {
    const client = architecture as ExplicitArchitecture;
    return { ...application, architecture: { ...client, decisions: { ...client.decisions, ...(transport ? { transport } : {}) } } };
  }
  const { fastify, logging, schedule, workers, modules, directories, ...owner } = architecture as ServerArchitectureConfig;
  const { units: moduleDirectory, ...otherDirectories } = directories;
  const authoredModules = Object.fromEntries(Object.entries(modules).map(([id, { portsAndAdapters, portsAndAdaptersLayout, storage }]) => [id,
    { extensions: { "ports-and-adapters": portsAndAdapters }, decisions: {
      ...(storage === undefined ? {} : { storage }),
      ...(portsAndAdaptersLayout === undefined ? {} : { "ports-and-adapters-layout": portsAndAdaptersLayout }),
    } }]));
  return { ...application, architecture: { ...owner, directories: { ...otherDirectories, modules: moduleDirectory }, modules: authoredModules, decisions: {},
    extensions: { http: fastify ? authoredHttpArchitecture(fastify) : null, logging: logging ?? null, schedule: schedule ?? null, workers: workers ?? null } } };
}

function projectApplication(input: AuthoredApplication): RepositoryApplication;
function projectApplication(input: AuthoredInput): ApplicationInput;
function projectApplication({ architecture: input, ...application }: AuthoredInput): ApplicationInput {
  if (application.profile.id === "react-client") {
    const architecture = input as AuthoredClientArchitecture;
    const { transport, ...values } = architecture.decisions;
    const decisions = { ...values } as Record<string, string | null>;
    if (!Object.hasOwn(decisions, layoutDecisionId)) {
      decisions[layoutDecisionId] = architecture.extensions["ports-and-adapters"] ? "flat" : null;
    }
    const features = Object.fromEntries(Object.entries(architecture.features).map(([name, feature]) => {
      const { extensions, ...definition } = feature;
      const featureDecisions = { ...definition.decisions };
      if (!Object.hasOwn(featureDecisions, layoutDecisionId)) {
        const enabled = extensions["ports-and-adapters"] ?? architecture.extensions["ports-and-adapters"];
        const inheritedLayout = architecture.extensions["ports-and-adapters"]
          ? decisions[layoutDecisionId] : null;
        featureDecisions[layoutDecisionId] = enabled ? inheritedLayout ?? "flat" : null;
      }
      return [name, { ...definition, extensions, decisions: featureDecisions }];
    }));
    return { ...application, units: Object.keys(architecture.features).sort(), ...(transport ? { transport } : {}),
      architecture: { ...architecture, decisions, features } };
  }
  const { modules: authoredModules, extensions, directories, ...owner } = omitField(input as AuthoredServerArchitecture, "decisions");
  const { modules: moduleDirectory, ...otherDirectories } = directories;
  const runtime = project(Object.fromEntries(Object.entries(extensions).map(([id, value]) => [id,
    id === "http" && value !== null ? projectHttpArchitecture(value as AuthoredHttpArchitecture) : value])), serverExtensionKeys);
  const modules = Object.fromEntries(Object.entries(authoredModules).map(([id, module]) => [id,
    { portsAndAdapters: module.extensions["ports-and-adapters"],
      ...(module.decisions.storage === undefined ? {} : { storage: module.decisions.storage }),
      ...(module.decisions["ports-and-adapters-layout"] === undefined ? {} : { portsAndAdaptersLayout: module.decisions["ports-and-adapters-layout"] }),
    }]));
  return { ...application, units: Object.keys(modules).sort(),
    architecture: { ...owner, directories: { ...otherDirectories, units: moduleDirectory }, modules,
      ...Object.fromEntries(Object.entries(runtime).filter(([, value]) => value !== null)) } };
}

export function authorOwnerArchitecture(profile: "react-client", architecture: ExplicitArchitecture, transport?: RepositoryApplication["transport"]): AuthoredClientArchitecture;
export function authorOwnerArchitecture(profile: "node-server", architecture: ServerArchitectureConfig): AuthoredServerArchitecture;
export function authorOwnerArchitecture(
  profile: RepositoryApplication["profile"]["id"], architecture: ExplicitArchitecture | ServerArchitectureConfig,
  transport?: RepositoryApplication["transport"],
): AuthoredClientArchitecture | AuthoredServerArchitecture {
  return authoredApplication({ profile: { id: profile, version: 1 }, architecture, transport }).architecture;
}

export function projectOwnerArchitecture(profile: "react-client", architecture: AuthoredClientArchitecture): {
  readonly architecture: ExplicitArchitecture; readonly transport?: RepositoryApplication["transport"];
};
export function projectOwnerArchitecture(profile: "node-server", architecture: AuthoredServerArchitecture): { readonly architecture: ServerArchitectureConfig };
export function projectOwnerArchitecture(
  profile: RepositoryApplication["profile"]["id"], architecture: AuthoredInput["architecture"],
): { architecture: RepositoryApplication["architecture"]; transport?: RepositoryApplication["transport"] } {
  const { architecture: projected, transport } = projectApplication({ profile: { id: profile, version: 1 }, architecture });
  return { architecture: projected, ...(transport === undefined ? {} : { transport }) };
}

function authoredPackage({ contract, policy, ...owner }: RepositoryPackage): AuthoredRepositoryConfig["packages"][string] {
  const extensions = keyed(policy, packageExtensionKeys);
  const decisions = keyed(policy, packageDecisionKeys);
  if (policy.portsAndAdapters === undefined) delete extensions["ports-and-adapters"];
  if (policy.portsAndAdaptersLayout === undefined) delete decisions["ports-and-adapters-layout"];
  const features = policy.features && mapOwners(policy.features, (item) => ({
    extensions: { "ports-and-adapters": item.portsAndAdapters },
    decisions: { [layoutDecisionId]: item.portsAndAdaptersLayout,
      ...(item.publicEntries ? { "public-entries": item.publicEntries } : {}) },
  }));
  return { ...owner, architecture: { extensions, ...(features ? { features } : {}),
    decisions: { ...decisions, contract: contract ?? null } } as AuthoredPackageArchitecture };
}

function projectPackage({ architecture, ...owner }: AuthoredRepositoryConfig["packages"][string]) {
  return { ...owner, ...projectPackageArchitecture(architecture) };
}

export function projectPackageArchitecture(architecture: AuthoredPackageArchitecture): Pick<RepositoryPackage, "policy" | "contract"> {
  const { extensions, decisions } = architecture;
  const policy: Record<string, unknown> = { ...project(extensions, packageExtensionKeys), ...project(decisions, packageDecisionKeys) };
  if (!Object.hasOwn(extensions, "ports-and-adapters")) delete policy.portsAndAdapters;
  if (!Object.hasOwn(decisions, "ports-and-adapters-layout")) delete policy.portsAndAdaptersLayout;
  if (architecture.features) policy.features = mapOwners(architecture.features, (item) => ({
    portsAndAdapters: item.extensions["ports-and-adapters"], portsAndAdaptersLayout: item.decisions[layoutDecisionId],
    ...(item.decisions["public-entries"] ? { publicEntries: item.decisions["public-entries"] } : {}),
  }));
  return { policy: policy as RepositoryPackage["policy"],
    ...(decisions.contract === null ? {} : { contract: decisions.contract }) };
}

function mapOwners<T, U>(entries: Readonly<Record<string, T>>, convert: (entry: T) => U) {
  return Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, convert(entry)]));
}

/** Use this at persistence boundaries; analysis consumes profile projections of the same choices. */
export function authorRepositoryConfiguration(config: RepositoryModelConfig | AuthoredRepositoryConfig): AuthoredRepositoryConfig {
  if (hasAuthoredArchitecture(config)) {
    const authored = structuredClone(config);
    for (const application of Object.values(authored.applications ?? {})) {
      if (application.profile?.id !== "react-client" || !application.architecture) continue;
      const architecture = application.architecture as AuthoredClientArchitecture;
      if (architecture.decisions && typeof architecture.decisions === "object" && !Array.isArray(architecture.decisions) &&
          !Object.hasOwn(architecture.decisions, layoutDecisionId)) {
        (architecture.decisions as Record<string, string | null>)[layoutDecisionId] = architecture.extensions?.["ports-and-adapters"] ? "flat" : null;
      }
      const inheritedLayout = architecture.extensions?.["ports-and-adapters"]
        ? architecture.decisions?.[layoutDecisionId] : null;
      for (const feature of Object.values(architecture.features ?? {})) {
        if (!feature.decisions || typeof feature.decisions !== "object" || Array.isArray(feature.decisions) ||
            Object.hasOwn(feature.decisions, layoutDecisionId)) continue;
        const enabled = feature.extensions?.["ports-and-adapters"] ?? architecture.extensions?.["ports-and-adapters"];
        (feature.decisions as Record<string, string | null>)[layoutDecisionId] = enabled ? (inheritedLayout as string | null) ?? "flat" : null;
      }
    }
    return authored;
  }
  const { applications: applicationEntries, packages: packageEntries, ...root } = structuredClone(config);
  return { architectureVersion, ...root, applications: mapOwners(applicationEntries, (entry) => authoredApplication(entry)), packages: mapOwners(packageEntries, authoredPackage) };
}

/** Translate a structurally validated declaration into existing profile inputs. */
export function projectRepositoryArchitecture(config: AuthoredRepositoryConfig): RepositoryModelConfig {
  const { applications: applicationEntries, packages: packageEntries, ...root } = omitField(config, "architectureVersion");
  return { ...root, applications: mapOwners(applicationEntries, (entry) => projectApplication(entry)), packages: mapOwners(packageEntries, projectPackage) };
}

export function validateAuthoredArchitecture(config: unknown): ExplicitArchitectureIssue[] {
  return validateDeclarations(authoredRepositoryConfigSchema, config);
}

const idFor = (keys: Keys, field: string) => Object.keys(keys).find((id) => keys[id] === field);

/** Locate a profile-model field in the authored document, including nested option patches. */
export function authoredConfigurationPath(keys: readonly string[]): readonly string[] {
  const [collection, id, container, field, entry, choice, ...rest] = keys;
  if (collection === "applications" && id !== undefined) {
    const root = [collection, id, "architecture"];
    if (container === "transport") return [...root, "decisions", "transport", ...keys.slice(3)];
    if (container !== "architecture") return keys;
    if (field === "directories" && entry === "units") return [...root, "directories", "modules", ...keys.slice(5)];
    if (field === "modules") {
      if (choice === "portsAndAdapters") return [...root, "modules", entry, "extensions", "ports-and-adapters", ...rest];
      if (choice === "storage") return [...root, "modules", entry, "decisions", "storage", ...rest];
      if (choice === "portsAndAdaptersLayout") return [...root, "modules", entry, "decisions", "ports-and-adapters-layout", ...rest];
      return keys;
    }
    const extension = idFor(serverExtensionKeys, field);
    if (!extension) return keys;
    const target = [...root, "extensions", extension];
    if (extension === "http" && entry === "options") return [...target, "decisions", ...(choice === undefined ? [] : [idFor(httpDecisionKeys, choice) ?? choice]), ...rest];
    if (extension === "http" && entry === "openapi") return [...target, "decisions", "openapi-import", ...keys.slice(5)];
    return [...target, ...keys.slice(4)];
  }
  if (collection === "packages" && id !== undefined) {
    const root = [collection, id, "architecture"];
    if (container === "contract") return [...root, "decisions", "contract", ...keys.slice(3)];
    if (container !== "policy") return keys;
    if (field === undefined) return root;
    if (field === "features") {
      const prefix = [...root, "features"];
      if (choice === "publicEntries") return [...prefix, entry, "decisions", "public-entries", ...rest];
      if (choice === "portsAndAdapters") return [...prefix, entry, "extensions", "ports-and-adapters", ...rest];
      if (choice === "portsAndAdaptersLayout") return [...prefix, entry, "decisions", layoutDecisionId, ...rest];
      return [...prefix, ...keys.slice(4)];
    }
    const extension = idFor(packageExtensionKeys, field);
    return [...root, extension ? "extensions" : "decisions", extension ?? idFor(packageDecisionKeys, field) ?? field, ...keys.slice(4)];
  }
  return keys;
}
