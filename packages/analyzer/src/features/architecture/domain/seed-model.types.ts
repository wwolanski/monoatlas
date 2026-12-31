import type { AuthoredRepositoryConfigV4 } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type {
  ArchitectureNodeKind, ArchitectureInput, ArchitectureOrigin, ArchitectureReferenceNode,
  DecisionReferenceArchitecture, Applications,
} from "#src/features/architecture/domain/model.types.js";
import type { AuthoredClientArchitecture, AuthoredRepositoryConfig } from "#src/features/architecture/domain/owner-architecture-config.types.js";
import type { UiArchitectureInput } from "#src/features/architecture/domain/ui-presentation-policy.types.js";

export interface ArchitectureSeedEntry extends ArchitectureReferenceNode {
  readonly content?: string;
  readonly reason: {
    readonly code: string;
    readonly message: string;
  };
  readonly provenance: readonly ArchitectureOrigin[];
}

export interface ArchitectureSeedPlan {
  readonly apiVersion: "monoatlas.architecture-seed/v2";
  readonly entries: readonly ArchitectureSeedEntry[];
}

export interface SeedSelection {
  /** Neutral starter implementations; new seed designs default to the minimal seed. Examples are independent. */
  readonly starters?: boolean;
  /** Per-feature storage starter overrides; omission for an owner inherits `starters`. */
  readonly storage?: readonly { readonly owner: string; readonly enabled: boolean }[];
  readonly excluded: readonly { readonly nodeId: string; readonly owner: string }[];
  readonly examples: readonly { readonly id: string; readonly owner: string }[];
}

export interface SeedPaths {
  readonly source: string;
  readonly features: string;
  readonly packages: string | null;
  readonly tests: string;
}

/** Fixed environment identity; React is required in every supported repository. */
export type SeedRuntime = "react-vite";

export interface SeedRuntimeAdapter {
  readonly version: number; readonly label: string; readonly description: string;
  readonly engines: Readonly<Record<string, string>>;
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
  readonly requiredNodes: readonly string[];
  readonly applicationEntrypoints: readonly string[];
  readonly reservedPathSegments: readonly string[];
  readonly reservedRoots: readonly string[];
  readonly roles: Readonly<Record<string, string>>; readonly review: readonly string[];
}

export interface SeedDesign {
  readonly apiVersion: "monoatlas.seed-design/v2";
  readonly catalogFingerprint: string;
  readonly architecture: AuthoredClientArchitecture;
  readonly applications: Applications;
  /** Resolved projection; configure an application's root instead of editing these paths. */
  readonly paths: SeedPaths;
  readonly selection: SeedSelection;
}

/** Composition adds parent directories and repository files without architecture nodes. */
export interface SeedProjectEntry extends Partial<ArchitectureSeedEntry> {
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly reason: ArchitectureSeedEntry["reason"];
  readonly repositoryOwners?: readonly {
    readonly kind: "application" | "server" | "package";
    readonly id: string;
    readonly workspaceId: string;
  }[];
  readonly technical: boolean;
  readonly contentFingerprint?: string;
}

export interface SeedProject {
  readonly authoredConfig?: AuthoredRepositoryConfigV4;
  /** Complete repository declaration for composed projects. Owner-local renders omit this field. */
  readonly config?: AuthoredRepositoryConfig;
  readonly apiVersion: "monoatlas.seed-project/v1";
  readonly design: SeedDesign;
  readonly architecture: SeedDesign["architecture"];
  readonly entries: readonly SeedProjectEntry[];
  readonly references: readonly DecisionReferenceArchitecture[];
  readonly fingerprint: string;
}
export interface SeedDesignOptions {
  readonly runtime?: SeedRuntime;
  readonly architecture?: ArchitectureInput | UiArchitectureInput | AuthoredClientArchitecture;
  readonly applications?: Applications;
  readonly paths?: { readonly packages?: string | null };
  readonly featureNames?: readonly string[];
  readonly selection?: Partial<SeedSelection>;
}
export interface SeedPresetMetadata {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly description: string;
  readonly featureNames: readonly string[];
  readonly architecture: ArchitectureInput;
  readonly selection: Partial<SeedSelection>;
}
