import type { ArchitecturePresetSelection } from "#src/features/architecture/domain/model.types.js";
import type { AuthoredClientArchitecture, AuthoredPackageArchitecture, AuthoredRepositoryConfig, AuthoredServerArchitecture } from "#src/features/architecture/domain/owner-architecture-config.types.js";

export type ArchitectureDefaultsProfile = "react-client" | "node-server" | "package";

export interface ArchitectureChoiceDeclarations {
  readonly extensions?: Readonly<Record<string, unknown>>;
  readonly decisions?: Readonly<Record<string, unknown>>;
}

interface FeatureChoices extends ArchitectureChoiceDeclarations {
  readonly presets?: Readonly<Record<string, ArchitecturePresetSelection>>;
}

interface ArchitectureDefaults extends ArchitectureChoiceDeclarations {
  readonly featureDefaults?: ArchitectureChoiceDeclarations;
  readonly moduleDefaults?: ArchitectureChoiceDeclarations;
}

type Client = Omit<AuthoredClientArchitecture, "extensions" | "decisions" | "features"> & ArchitectureChoiceDeclarations & {
  readonly featureDefaults?: ArchitectureChoiceDeclarations;
  readonly features: Readonly<Record<string, FeatureChoices>>;
};
type Server = Omit<AuthoredServerArchitecture, "extensions" | "decisions" | "modules"> & ArchitectureChoiceDeclarations & {
  readonly moduleDefaults?: ArchitectureChoiceDeclarations;
  readonly modules: Readonly<Record<string, ArchitectureChoiceDeclarations>>;
};
type Package = Omit<AuthoredPackageArchitecture, "extensions" | "decisions" | "features"> & ArchitectureChoiceDeclarations & {
  readonly featureDefaults?: ArchitectureChoiceDeclarations;
  readonly features?: Readonly<Record<string, ArchitectureChoiceDeclarations>>;
};

export interface AuthoredRepositoryConfigV4 extends Omit<AuthoredRepositoryConfig, "architectureVersion" | "applications" | "packages"> {
  readonly architectureVersion: 4;
  readonly defaults: Readonly<Record<ArchitectureDefaultsProfile, ArchitectureDefaults>>;
  readonly applications: Readonly<Record<string, Omit<AuthoredRepositoryConfig["applications"][string], "architecture"> & { readonly architecture: Client | Server }>>;
  readonly packages: Readonly<Record<string, Omit<AuthoredRepositoryConfig["packages"][string], "architecture"> & { readonly architecture: Package }>>;
}

export type ArchitectureChoiceLevel = "profile" | "owner" | "owner-template" | "unit" | "preset";

export interface ArchitectureChoiceOrigin {
  readonly level: ArchitectureChoiceLevel;
  readonly keys: readonly string[];
  readonly preset?: { readonly id: string; readonly version: number };
}

export interface ResolvedArchitectureChoice {
  readonly kind: "extensions" | "decisions";
  readonly id: string;
  readonly value: unknown;
  readonly active: boolean;
  readonly blockedBy: readonly string[];
  readonly source: ArchitectureChoiceOrigin | null;
  readonly editKeys: readonly string[];
}

export interface ArchitectureDefaultsOwner {
  readonly id: string;
  readonly profile: ArchitectureDefaultsProfile;
  readonly choices: readonly ResolvedArchitectureChoice[];
  readonly template?: readonly ResolvedArchitectureChoice[];
  readonly unitKind?: "feature" | "module";
  readonly units: Readonly<Record<string, readonly ResolvedArchitectureChoice[]>>;
}

export interface ArchitectureDefaultsResolution {
  readonly applications: Readonly<Record<string, ArchitectureDefaultsOwner>>;
  readonly packages: Readonly<Record<string, ArchitectureDefaultsOwner>>;
}

export type ArchitectureChoiceTarget =
  { readonly profile: ArchitectureDefaultsProfile; readonly scope: "owner" | "template" } |
  { readonly owner: { readonly kind: "application" | "package"; readonly id: string }; readonly scope: "owner" | "template" } |
  { readonly owner: { readonly kind: "application" | "package"; readonly id: string }; readonly scope: "feature" | "module"; readonly unit: string };

export type ArchitectureChoiceEdit = {
  readonly target: ArchitectureChoiceTarget;
  readonly choice: "extensions" | "decisions";
  readonly id: string;
} & ({ readonly action: "set"; readonly value: unknown } | { readonly action: "inherit" });

export interface ArchitectureChoiceRecipient {
  readonly owner: { readonly kind: "application" | "package"; readonly id: string };
  readonly scope: "owner" | "template" | "unit";
  readonly unit?: string;
  readonly before?: ResolvedArchitectureChoice;
  readonly after?: ResolvedArchitectureChoice;
}

export interface ArchitectureChoiceEditResult {
  readonly config: AuthoredRepositoryConfigV4;
  readonly editKeys: string[];
  readonly changed: ArchitectureChoiceRecipient[];
  readonly overridden: ArchitectureChoiceRecipient[];
}

export interface ArchitectureAliasFact {
  readonly anchor: string;
  readonly keys: readonly string[];
  readonly anchorKeys: readonly string[];
  readonly line: number;
  readonly column: number;
}


export interface ArchitectureDefaultsTransfer {
  readonly from: readonly string[];
  readonly to: readonly string[];
}
