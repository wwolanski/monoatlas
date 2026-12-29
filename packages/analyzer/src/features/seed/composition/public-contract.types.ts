import type { ServerArchitectureConfig, AuthoredServerArchitecture, RepositoryDesign, RepositoryDesignV3, AuthoredRepositoryConfig, AuthoredRepositoryConfigV4, ArchitectureContentKind } from "#src/features/architecture/index.js";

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

export interface RepositorySeedProject<D = RepositoryDesign | RepositoryDesignV3> {
  readonly apiVersion: "monoatlas.seed-project/v1";
  readonly design: D;
  readonly config: AuthoredRepositoryConfig;
  readonly authoredConfig: AuthoredRepositoryConfigV4;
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
