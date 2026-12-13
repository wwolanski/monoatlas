import type {
  ServerArchitectureConfig, AuthoredServerArchitecture, RepositoryDesign, AuthoredRepositoryConfig,
  ArchitectureContentKind, SystemSeedDesign, ReferenceArchitecture, SeedSelection,
  ArchitectureSeedPlan, SeedDesignOptions, SeedDesign, SeedProject,
} from "#src/features/architecture/index.js";
import {
  getArchitectureSeedPlan as implementGetArchitectureSeedPlan,
  createSeedDesign as implementCreateSeedDesign, createSeedProject as implementCreateSeedProject,
} from "#src/features/seed/composition/client-seed.js";
import {
  createRepositorySeedProject as implementCreateRepositorySeedProject,
} from "#src/features/seed/composition/repository-seed.js";
import {
  createServerSeedDesign as implementCreateServerSeedDesign,
  createServerSeedProject as implementCreateServerSeedProject,
} from "#src/features/seed/composition/server-seed.js";
import {
  createSystemSeedProject as implementCreateSystemSeedProject,
  createSystemIntegrationPlan as implementCreateSystemIntegrationPlan,
} from "#src/features/seed/composition/system-seed.js";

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

export const createServerSeedDesign: (input?: ServerSeedOptions | ServerSeedDesign |
  (Pick<ServerSeedDesign, "architecture"> & Partial<Pick<ServerSeedDesign, "applicationId" | "root" | "starters" | "example" | "exposeHeadRoutes">>)) => ServerSeedDesign = implementCreateServerSeedDesign;

export const createSystemSeedProject: (input: SystemSeedDesign) => {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: SystemSeedDesign;
  readonly architecture: { readonly profile: "full-system"; readonly version: 1 };
  readonly config: AuthoredRepositoryConfig;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string; readonly content?: string; readonly contentFingerprint?: string; readonly technical: true; readonly reason: { readonly code: string; readonly message: string } }[];
  readonly fingerprint: string;
} = implementCreateSystemSeedProject;

export const createSystemIntegrationPlan: (before: SystemSeedDesign, after: SystemSeedDesign) => {
  readonly apiVersion: "monoatlas.system-integration-plan/v1";
  readonly beforeFingerprint: string; readonly afterFingerprint: string;
  readonly status: "requires-work" | "unchanged";
  readonly operations: readonly { readonly kind: "create" | "update" | "delete"; readonly path: string; readonly beforeFingerprint: string | null; readonly afterFingerprint: string | null; readonly content?: string }[];
  readonly tasks: readonly string[]; readonly execution: "not-run"; readonly limitations: readonly string[];
} = implementCreateSystemIntegrationPlan;

export const publicCreateServerSeedProject: (input: ServerSeedDesign, declaredRuntime?: {
  readonly fastify?: ServerArchitectureConfig["fastify"] | null;
  readonly schedule?: ServerArchitectureConfig["schedule"] | null;
  readonly workers?: ServerArchitectureConfig["workers"] | null;
  readonly logging?: ServerArchitectureConfig["logging"];
}) => {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: ServerSeedDesign;
  readonly architecture: ServerArchitectureConfig; readonly fingerprint: string;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string;
    readonly content?: string; readonly contentKind: ArchitectureContentKind;
    readonly technical: boolean; readonly reason: { readonly code: string; readonly message: string } }[];
} = implementCreateServerSeedProject;

export const createRepositorySeedProject: (design: RepositoryDesign) => RepositorySeedProject = implementCreateRepositorySeedProject;

export const publicGetArchitectureSeedPlan: (reference: ReferenceArchitecture, options?: {
  readonly includeRoots?: readonly ("packages" | "tests")[];
  readonly selection?: Partial<SeedSelection>;
}) => ArchitectureSeedPlan = implementGetArchitectureSeedPlan;

export const createSeedDesign: (options?: SeedDesignOptions) => SeedDesign = implementCreateSeedDesign;

export const createSeedProject: (design: SeedDesign) => SeedProject = implementCreateSeedProject;
