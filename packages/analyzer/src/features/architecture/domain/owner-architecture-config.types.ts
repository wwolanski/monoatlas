import type { ExplicitArchitecture } from "#src/features/architecture/domain/model.types.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { FastifyArchitectureConfig, FastifyRuntimeOptions, PackageContract, RepositoryApplication, RepositoryModelConfig, RepositoryPackage, ServerArchitectureConfig } from "#src/features/architecture/domain/repository-model.types.js";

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
  readonly decisions: Readonly<Record<string, string | boolean | null | RepositoryApplication["transport"]>> & { readonly "named-exports"?: boolean } & Pick<RepositoryApplication, "transport">;
}

export interface AuthoredServerArchitecture extends Omit<ServerArchitectureConfig, "directories" | "modules" | "fastify" | "logging" | "schedule" | "workers" | "typedSwitchExhaustiveness"> {
  readonly directories: Omit<ServerArchitectureConfig["directories"], "units"> & { readonly modules: string };
  readonly extensions: {
    readonly http: AuthoredHttpArchitecture | null;
    readonly logging: NonNullable<ServerArchitectureConfig["logging"]> | null;
    readonly schedule: NonNullable<ServerArchitectureConfig["schedule"]> | null;
    readonly workers: NonNullable<ServerArchitectureConfig["workers"]> | null;
  };
  readonly decisions: { readonly "named-exports"?: boolean; readonly "typed-switch-exhaustiveness"?: true | null };
  readonly modules: Readonly<Record<string, {
    readonly extensions: { readonly "ports-and-adapters": boolean };
    readonly decisions: { readonly storage?: "memory" | "postgres"; readonly "planned-storage"?: "memory" | "postgres"; readonly "storage-binding"?: ServerArchitectureConfig["modules"][string]["storageBinding"]; readonly "ports-and-adapters-layout"?: "flat" | "directional"; readonly portable: PortableArchitecture | null };
  }>>;
}

export interface AuthoredPackageArchitecture {
  readonly extensions: {
    readonly "package-policy": boolean;
    readonly "public-imports": boolean;
    readonly "ports-and-adapters"?: boolean;
    readonly "source-lint": boolean;
  };
  readonly decisions: Pick<RepositoryPackage["policy"], "layout" | "layers"> & {
    readonly "source-entrypoints": readonly string[];
    readonly "allowed-dependencies": readonly string[] | null;
    readonly "ports-and-adapters-layout"?: "flat" | "directional" | null;
    readonly facade: RepositoryPackage["policy"]["facade"];
    readonly portable: PortableArchitecture | null;
    readonly "typed-switch-exhaustiveness"?: true | null;
    readonly "shared-layers"?: NonNullable<RepositoryPackage["policy"]["sharedLayers"]> | null;
    readonly contract: PackageContract | null;
  };
  readonly features?: Readonly<Record<string, {
    readonly extensions: { readonly "ports-and-adapters": boolean };
    readonly decisions: { readonly "ports-and-adapters-layout": "flat" | "directional" | null;
      readonly "public-entries"?: readonly string[]; readonly portable: PortableArchitecture | null; readonly "typed-switch-exhaustiveness"?: true | null };
  }>>;
}

export interface AuthoredRepositoryConfig extends Omit<RepositoryModelConfig, "applications" | "packages"> {
  readonly architectureVersion: 3;
  readonly applications: Readonly<Record<string, Omit<RepositoryApplication, "architecture" | "transport" | "units" | "namedExports"> & {
    readonly architecture: AuthoredClientArchitecture | AuthoredServerArchitecture;
  }>>;
  readonly packages: Readonly<Record<string, Omit<RepositoryPackage, "policy" | "contract"> & { readonly architecture: AuthoredPackageArchitecture }>>;
}
