import type {
  ArchitectureSeedEntry, ArchitectureSeedPlan, DecisionReferenceArchitecture, ExplicitArchitecture,
  NormalizedDecisionArchitecture, RepositoryModelConfig, SeedDesign, SeedPaths, SeedProjectEntry, SeedSelection, SeedRuntime,
} from "#src/features/architecture/index.js";

export interface SeedProjectRenderDesign extends Omit<SeedDesign, "architecture"> {
  readonly architecture: ExplicitArchitecture;
  readonly featureNames: readonly string[];
  readonly runtime: SeedRuntime;
}

export interface SeedProjectRuntimeProjection {
  readonly entries: readonly (Omit<SeedProjectEntry, "technical"> & { readonly technical?: boolean })[];
  readonly tooling: Readonly<Record<string, string>>;
  readonly toolingMetadata?: Readonly<Record<string, Partial<SeedProjectEntry>>>;
}

interface SeedProjectCompositionOwner {
  readonly kind: "application" | "server" | "package";
  readonly id: string;
  readonly workspaceId: string;
  readonly root: string;
  readonly entries: readonly SeedProjectEntry[];
  readonly profile?: string;
  readonly packageDependencies?: readonly string[];
}

export interface SeedProjectCompositionProjection {
  readonly entries: readonly SeedProjectEntry[];
  readonly fingerprint: string;
}

export interface SeedProjectOperations {
  readonly getSeedCatalogFingerprint: () => string;
  readonly getArchitectureSeedPlan: (
    reference: DecisionReferenceArchitecture,
    options: { readonly includeRoots?: readonly ("packages" | "tests")[]; readonly selection?: Partial<SeedSelection> },
  ) => ArchitectureSeedPlan;
  readonly createSeedTooling: (
    design: SeedProjectRenderDesign,
    sourceEntries: readonly (ArchitectureSeedEntry & { readonly technical?: boolean })[],
  ) => Readonly<Record<string, string>>;
  readonly createSeedRuntime: (
    design: SeedProjectRenderDesign,
    references: readonly DecisionReferenceArchitecture[],
    sourceEntries: readonly (ArchitectureSeedEntry & { readonly technical?: boolean })[],
    tooling: Readonly<Record<string, string>>,
    connectedInventory?: boolean,
  ) => SeedProjectRuntimeProjection;
  readonly composeRepositorySeed: (input: {
    readonly config: RepositoryModelConfig;
    readonly owners: readonly SeedProjectCompositionOwner[];
  }) => SeedProjectCompositionProjection;
}

export interface SeedPlanDesign {
  readonly architecture: SeedProjectRenderDesign["architecture"] | NormalizedDecisionArchitecture;
  readonly paths: SeedPaths;
  readonly featureNames: readonly string[];
  readonly selection: SeedSelection;
}
