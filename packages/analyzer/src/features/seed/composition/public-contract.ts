import type { AuthoredRepositoryConfigV4, RepositoryDesignV3 } from "#src/features/architecture/index.js";
import type {
  ServerArchitectureConfig, RepositoryDesign, AuthoredRepositoryConfig,
  ArchitectureContentKind, SystemSeedDesign, ReferenceArchitecture, SeedSelection,
  ArchitectureSeedPlan, SeedDesignOptions, SeedDesign, SeedProject
} from "#src/features/architecture/index.js";
import {
  getArchitectureSeedPlan, createSeedDesign, createSeedProject,
} from "#src/features/seed/composition/client-seed.js";
import type { RepositorySeedProject, ServerSeedDesign, ServerSeedOptions } from "#src/features/seed/composition/public-contract.types.js";
import { createRepositorySeedProject } from "#src/features/seed/composition/repository-seed.js";
import {
  createServerSeedDesign, createServerSeedProject,
} from "#src/features/seed/composition/server-seed.js";
import {
  createSystemSeedProject, createSystemIntegrationPlan,
} from "#src/features/seed/composition/system-seed.js";

export const publicCreateServerSeedDesign: (input?: ServerSeedOptions | ServerSeedDesign |
  (Pick<ServerSeedDesign, "architecture"> & Partial<Pick<ServerSeedDesign, "applicationId" | "root" | "starters" | "example" | "exposeHeadRoutes">>)) => ServerSeedDesign = createServerSeedDesign;

export const publicCreateSystemSeedProject: (input: SystemSeedDesign) => {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: SystemSeedDesign;
  readonly architecture: { readonly profile: "full-system"; readonly version: 1 };
  readonly config: AuthoredRepositoryConfig;
  readonly authoredConfig: AuthoredRepositoryConfigV4;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string; readonly content?: string; readonly contentFingerprint?: string; readonly technical: true; readonly reason: { readonly code: string; readonly message: string } }[];
  readonly fingerprint: string;
} = createSystemSeedProject;

export const publicCreateSystemIntegrationPlan: (before: SystemSeedDesign, after: SystemSeedDesign) => {
  readonly apiVersion: "monoatlas.system-integration-plan/v1";
  readonly beforeFingerprint: string; readonly afterFingerprint: string;
  readonly status: "requires-work" | "unchanged";
  readonly operations: readonly { readonly kind: "create" | "update" | "delete"; readonly path: string; readonly beforeFingerprint: string | null; readonly afterFingerprint: string | null; readonly content?: string }[];
  readonly tasks: readonly string[]; readonly execution: "not-run"; readonly limitations: readonly string[];
} = createSystemIntegrationPlan;

export const publicCreateServerSeedProject: (input: ServerSeedDesign, declaredRuntime?: {
  readonly fastify?: ServerArchitectureConfig["fastify"] | null;
  readonly schedule?: ServerArchitectureConfig["schedule"] | null;
  readonly workers?: ServerArchitectureConfig["workers"] | null;
  readonly logging?: ServerArchitectureConfig["logging"];
}) => {
  readonly apiVersion: "monoatlas.seed-project/v1"; readonly design: ServerSeedDesign;
  readonly architecture: ServerArchitectureConfig; readonly fingerprint: string;
  readonly config: AuthoredRepositoryConfig;
  readonly authoredConfig: AuthoredRepositoryConfigV4;
  readonly entries: readonly { readonly kind: "file" | "directory"; readonly path: string;
    readonly content?: string; readonly contentKind: ArchitectureContentKind;
    readonly technical: boolean; readonly reason: { readonly code: string; readonly message: string } }[];
} = createServerSeedProject;

export const publicCreateRepositorySeedProject: {
  (design: RepositoryDesign): RepositorySeedProject;
  (design: RepositoryDesignV3): RepositorySeedProject<RepositoryDesignV3>;
  (design: RepositoryDesign | RepositoryDesignV3): RepositorySeedProject<RepositoryDesign | RepositoryDesignV3>;
} = createRepositorySeedProject;

export const publicGetArchitectureSeedPlan: (reference: ReferenceArchitecture, options?: {
  readonly includeRoots?: readonly ("packages" | "tests")[];
  readonly selection?: Partial<SeedSelection>;
}) => ArchitectureSeedPlan = getArchitectureSeedPlan;

export const publicCreateSeedDesign: (options?: SeedDesignOptions) => SeedDesign = createSeedDesign;

export const publicCreateSeedProject: (design: SeedDesign) => SeedProject = createSeedProject;
