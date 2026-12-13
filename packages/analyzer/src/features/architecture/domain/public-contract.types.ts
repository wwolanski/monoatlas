import type { FastifyRuntimeOptions, ServerArchitectureConfig, RepositoryPackage, PackageContract } from "#src/features/architecture/domain/repository-model.types.js";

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
