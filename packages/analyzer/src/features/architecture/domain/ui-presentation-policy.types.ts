import type { ArchitectureFeatureSelections, ArchitectureInput, DecisionReferenceArchitecture, ExplicitArchitecture, ExplicitArchitectureFeature, NormalizedArchitecture } from "#src/features/architecture/domain/model.types.js";
import type { PortableArchitecture } from "#src/features/architecture/domain/portable-architecture.types.js";
import type { RepositoryPackage } from "#src/features/architecture/domain/repository-model.types.js";

/** Explicit, optional UI policy declarations. Paths are relative to the named owner. */
export interface UiPolicyScope { readonly owner: string; readonly paths: readonly string[] }
export interface UiStyleIntegrity {
  readonly moduleExports: { readonly semantics: "css-modules"; readonly exportConvention: "as-is" | "camel-case" | "camel-case-only" | "dashes" | "dashes-only"; readonly importBindings: "default" } | null;
  readonly customProperties: { readonly styleSources: readonly UiPolicyScope[]; readonly externalSupplies: readonly { readonly provider: string; readonly names: readonly string[] }[] } | null;
  readonly behavioralSelectors: boolean; readonly unusedPrivateExports: boolean; readonly cascadeConflicts: boolean; readonly inventoryAudit: boolean;
}
export interface UiDomContractDefinition {
  readonly kind: "attribute" | "custom-property" | "container"; readonly name: string; readonly paths: readonly string[];
  readonly visibility: "private" | "public"; readonly affects: readonly UiPolicyScope[]; readonly consumers: readonly UiPolicyScope[];
  readonly writers: readonly UiPolicyScope[]; readonly values: readonly string[];
}
export interface UiDomContracts {
  readonly enforce: Readonly<Record<"readAttributes" | "readCustomProperties" | "readContainers" | "writeAttributes" | "writeCustomProperties" | "writeContainers", boolean>>;
  readonly definitions: readonly UiDomContractDefinition[];
  readonly external: readonly (Omit<UiDomContractDefinition, "paths" | "visibility"> & { readonly provider: string })[];
}
type UiSignalSource = { readonly kind: "global"; readonly name: string } | { readonly kind: "import"; readonly module: string; readonly export: string };
export interface UiPresentationPolicy {
  readonly affects: readonly UiPolicyScope[];
  readonly signals: readonly { readonly source: UiSignalSource; readonly operation: "call" | "read" | "subscribe";
    readonly firstArgument: readonly string[] | null; readonly allowed: readonly UiPolicyScope[] }[];
}
export interface UiHostPreferences {
  readonly affects: readonly UiPolicyScope[];
  readonly keys: readonly { readonly match: { readonly kind: "exact" | "prefix"; readonly value: string }; readonly allowed: readonly UiPolicyScope[] }[];
  readonly sinks: readonly ({ readonly source: { readonly kind: "web-storage"; readonly method: "getItem" | "setItem" | "removeItem" } | { readonly kind: "import"; readonly module: string; readonly export: string }; readonly argument: number; readonly propertyPath: readonly string[] } |
    { readonly source: { readonly kind: "jsx-prop"; readonly module: string; readonly export: string }; readonly prop: string; readonly propertyPath: readonly string[] })[];
}
export interface UiPresentationDecisions {
  readonly "ui-style-integrity"?: UiStyleIntegrity | null;
  readonly "ui-dom-contracts"?: UiDomContracts | null;
  readonly "ui-presentation-policy"?: UiPresentationPolicy | null;
  readonly "ui-host-preferences"?: UiHostPreferences | null;
  readonly "typed-switch-exhaustiveness"?: true | null;
}

/** Typed alternatives for architecture declarations that include structured decisions. */
export type UiDecisionValue = string | null | true | UiStyleIntegrity | UiDomContracts | UiPresentationPolicy | UiHostPreferences;
export type UiDecisionSelections = Readonly<Record<string, UiDecisionValue>> & UiPresentationDecisions;
export type UiArchitectureFeatureInput = Omit<ArchitectureFeatureSelections, "decisions"> & {
  readonly decisions?: UiDecisionSelections;
};
export type UiArchitectureInput = Omit<ArchitectureInput, "decisions" | "features"> & {
  readonly decisions?: UiDecisionSelections;
  readonly features?: Readonly<Record<string, UiArchitectureFeatureInput>>;
};
export type UiExplicitArchitecture = Omit<ExplicitArchitecture, "decisions" | "features"> & {
  readonly decisions: UiDecisionSelections;
  readonly features: Readonly<Record<string, Omit<ExplicitArchitectureFeature, "decisions"> & { readonly decisions: UiDecisionSelections }>>;
};
export type UiPortableArchitecture = Omit<PortableArchitecture, "decisions"> & {
  readonly decisions: UiDecisionSelections;
};
export type UiNormalizedArchitecture = Omit<NormalizedArchitecture, "decisions" | "features"> & {
  readonly decisions: UiDecisionSelections;
  readonly features: Readonly<Record<string, UiArchitectureFeatureInput & { readonly decisions: UiDecisionSelections; readonly extensions: Readonly<Record<string, boolean>> }>>;
};
export type UiReferenceArchitecture = Omit<DecisionReferenceArchitecture, "architecture"> & {
  readonly architecture: UiNormalizedArchitecture;
};
export type UiPackagePolicy = Omit<RepositoryPackage["policy"], "portable" | "features"> & {
  readonly portable?: UiPortableArchitecture | null;
  readonly features?: Readonly<Record<string, Omit<NonNullable<RepositoryPackage["policy"]["features"]>[string], "portable"> & { readonly portable?: UiPortableArchitecture | null }>>;
};
