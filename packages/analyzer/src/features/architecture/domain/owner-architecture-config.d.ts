import type { ArchitectureJsonSchema, ExplicitArchitecture } from "#src/features/architecture/domain/model.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, PackageContract, RepositoryApplication, RepositoryModelConfig, RepositoryPackage, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.js";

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
    readonly decisions: { readonly "ports-and-adapters-layout": "flat" | "directional" | null };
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

export function authorRepositoryConfiguration(config: RepositoryModelConfig | AuthoredRepositoryConfig): AuthoredRepositoryConfig;
export function authorOwnerArchitecture(profile: "react-client", architecture: ExplicitArchitecture, transport?: RepositoryApplication["transport"]): AuthoredClientArchitecture;
export function authorOwnerArchitecture(profile: "node-server", architecture: ServerArchitectureConfig): AuthoredServerArchitecture;
export function projectOwnerArchitecture(profile: "react-client", architecture: AuthoredClientArchitecture): {
  readonly architecture: ExplicitArchitecture; readonly transport?: RepositoryApplication["transport"];
};
export function projectOwnerArchitecture(profile: "node-server", architecture: AuthoredServerArchitecture): { readonly architecture: ServerArchitectureConfig };

export const ownerArchitectureSchemas: Readonly<Record<"react-client" | "node-server" | "package", ArchitectureJsonSchema>>;
export const authoredRepositoryConfigSchema: ArchitectureJsonSchema;
export function authoredConfigurationPath(keys: readonly string[]): readonly string[];
export function hasAuthoredArchitecture(input: unknown): boolean;
export function projectPackageArchitecture(architecture: AuthoredPackageArchitecture): Pick<RepositoryPackage, "policy" | "contract">;
export function projectRepositoryArchitecture(input: AuthoredRepositoryConfig): RepositoryModelConfig;
