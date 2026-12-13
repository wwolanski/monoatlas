import type {
  Applications, ArchitectureContentKind, AuthoredRepositoryConfig, PackageCapability, PackageContract, RepositoryDesign,
  RepositoryModelConfig, RepositoryPackage, SeedDesignOptions, SeedProject, SeedProjectEntry,
  SeedSelection, ServerArchitectureConfig, SystemSeedDesign,
} from "#src/features/architecture/index.js";
import type { createServerSeedDesign } from "#src/features/architecture/index.js";
import type { SeedProjectCompositionProjection } from "#src/features/seed/application/ports/out/types/seed-project-operations-port.js";

interface ClientSeedProjectInput {
  readonly id: string;
  readonly root: string;
  readonly units: readonly string[];
  readonly architecture: SeedDesignOptions["architecture"];
  readonly testing?: Applications[string]["testing"];
  readonly scaffolding?: { readonly version: 1; readonly selection?: Partial<SeedSelection>; readonly runtime?: "react-vite" } | null;
  readonly connectedInventory: boolean;
}

export interface PackageBlueprintInput {
  readonly name: string;
  readonly blueprint: PackageContract["kind"];
  readonly distribution: PackageContract["distribution"];
  readonly examples: boolean;
  readonly inventoryWarehouse?: boolean;
  readonly policy: RepositoryPackage["policy"];
}

interface PackageBlueprintResult {
  readonly capabilities: readonly PackageCapability[];
  readonly contract: PackageContract;
  readonly policy: RepositoryPackage["policy"];
  readonly files: readonly { readonly path: string; readonly contents: string; readonly contentKind: ArchitectureContentKind }[];
}

export interface RepositorySeedOperations {
  readonly createClientSeedProject: (input: ClientSeedProjectInput) => SeedProject;
  readonly createServerArchitecture: (input: { readonly units: readonly string[]; readonly modules?: ServerArchitectureConfig["modules"] }) => ServerArchitectureConfig;
  readonly createServerSeedProject: (
    input: ReturnType<typeof createServerSeedDesign>,
    declaredRuntime?: {
      readonly fastify?: ServerArchitectureConfig["fastify"] | null;
      readonly schedule?: ServerArchitectureConfig["schedule"] | null;
      readonly workers?: ServerArchitectureConfig["workers"] | null;
      readonly logging?: ServerArchitectureConfig["logging"];
    },
  ) => {
    readonly architecture: ServerArchitectureConfig;
    readonly entries: readonly SeedProjectEntry[];
  };
  readonly renderPackageBlueprint: (input: PackageBlueprintInput) => PackageBlueprintResult;
  readonly renderSystemSeed: (input: SystemSeedDesign) => {
    readonly config: AuthoredRepositoryConfig;
    readonly entries: readonly SeedProjectEntry[];
  };
  readonly createInventoryServerEntries: (input: {
    readonly root: string;
    readonly architecture: ServerArchitectureConfig;
    readonly operations: NonNullable<RepositoryModelConfig["system"]>["operations"];
    readonly contractsPackage?: string;
    readonly corePackage?: string;
    readonly warehousePackage?: string;
  }) => readonly unknown[];
  readonly createInventoryReservationTestEntry: (input: { readonly root: string; readonly publicEntry: string }) => unknown;
  readonly createInventoryReservationE2EEntries: (input: {
    readonly root: string;
    readonly manifestEntry: { readonly path: string; readonly content?: string } | undefined;
    readonly clientWorkspaceName: string;
    readonly apiWorkspaceName: string;
    readonly transport: NonNullable<RepositoryModelConfig["applications"][string]["transport"]>;
    readonly corsOrigin?: { readonly value?: string; readonly env?: string };
  }) => readonly unknown[];
  readonly createInventoryClientEntries: (input: {
    readonly root: string;
    readonly entries: readonly SeedProjectEntry[];
    readonly operations: NonNullable<RepositoryModelConfig["system"]>["operations"];
    readonly contractsPackage: string;
    readonly transport: NonNullable<RepositoryModelConfig["applications"][string]["transport"]>;
  }) => readonly unknown[];
  readonly composeRepositorySeed: (input: {
    readonly config: RepositoryModelConfig;
    readonly owners: readonly {
      readonly kind: "application" | "server" | "package";
      readonly id: string;
      readonly workspaceId: string;
      readonly root: string;
      readonly profile?: string;
      readonly packageDependencies?: readonly string[];
      readonly entries: readonly SeedProjectEntry[];
    }[];
  }) => SeedProjectCompositionProjection;
}

export interface RepositorySeedResult {
  readonly apiVersion: "monoatlas.seed-project/v1";
  readonly design: RepositoryDesign;
  readonly config: AuthoredRepositoryConfig;
  readonly architecture: { readonly profile: "full-system"; readonly version: 1 } | { readonly profile: "repository-model" };
  readonly entries: readonly SeedProjectEntry[];
  readonly fingerprint: string;
}
