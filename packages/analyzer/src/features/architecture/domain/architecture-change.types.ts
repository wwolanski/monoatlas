import type { PortAdapterRelation, PortAdapterGraph } from "#src/features/architecture/domain/import-boundaries.types.js";
import type {
  ArchitectureNodeKind, ArchitectureNodePresence, ArchitectureFileRequirement, ArchitectureStatePolicy,
  ArchitecturePresetRecord, ArchitectureDecisionRecord, ArchitectureExtensionRecord,
  ArchitecturePolicyBinding, ClientTestingOptions,
} from "#src/features/architecture/domain/model.types.js";
import type { ArchitectureSeedEntry } from "#src/features/architecture/domain/seed-model.types.js";

/** A concrete application owns every client architecture change. */
export interface ApplicationChangeScope {
  readonly kind: "application";
  readonly applicationId: string;
}
export type ArchitectureChangeScope = ApplicationChangeScope;
export type AddFeatureApplicationScope = ApplicationChangeScope;

interface ArchitectureChangeRequestFields {
  readonly testing?: ClientTestingOptions;
  /** Complete explicit add-package fields; Node planning validates them together. */
  readonly packageId?: string;
  readonly workspaceId?: string;
  readonly name?: string;
  readonly root?: string;
  readonly blueprint?: "contracts" | "pure" | "browser" | "node" | "tooling";
  readonly distribution?: "source" | "publishable";
  readonly examples?: boolean;
  readonly consumers?: readonly string[];
  /** A null entry removes the explicit selection and restores inheritance. */
  readonly decisions?: Readonly<Record<string, string | null>>;
  readonly extensions?: Readonly<Record<string, boolean | null>>;
  readonly presets?: Readonly<Record<string, { readonly preset: string; readonly version: number } | null>>;
  /** Explicit repository-relative destinations for an organize-api migration. */
  readonly moves?: readonly { readonly from: string; readonly to: string }[];
  readonly policy?: {
    readonly rules?: Readonly<Record<string, boolean | Readonly<Record<string, unknown>> | null>>;
    readonly ignores?: readonly string[];
    readonly tools?: Readonly<Partial<Record<"eslint" | "typecheck" | "knip", { readonly enabled: boolean }>>>;
  };
}

/** A pure catalog comparison is already isolated to one application's contract. */
export type ArchitectureContractChangeRequest = ArchitectureChangeRequestFields & {
  readonly kind: string;
  readonly feature?: string;
  readonly scope?: { readonly kind: "repository" };
};

/** Filesystem planning always identifies the owner of the change. */
export type ArchitectureChangeRequest =
  | ConfigurePackagePortsChangeRequest
  | (ArchitectureChangeRequestFields & {
      readonly kind: "add-feature" | "organize-api" | "configure-library" | "configure-ports-and-adapters";
      readonly feature: string;
      readonly scope: ApplicationChangeScope;
    })
  | (ArchitectureChangeRequestFields & {
      readonly kind: "configure-state" | "configure-architecture";
      readonly feature?: string;
      readonly scope: ApplicationChangeScope;
    })
  | (ArchitectureChangeRequestFields & {
      readonly kind: "configure-tests";
      readonly feature?: never;
      readonly scope: ApplicationChangeScope;
    });

/** Adopt exact, reviewed Fastify route observations into one application's contract. */
export interface ConfigureFastifyRoutesChangeRequest {
  readonly kind: "configure-fastify-routes";
  readonly scope: ApplicationChangeScope;
  readonly routes: readonly { readonly method: string; readonly url: string; readonly allowWeakening?: true }[];
  readonly expectedFingerprint: string;
}

/** Strict public shape for configure-ports-and-adapters JSON requests. */
export type ConfigurePackagePortsChangeRequest = {
  readonly kind: "configure-ports-and-adapters";
  readonly scope: { readonly kind: "package"; readonly packageId: string; readonly feature?: string };
  readonly feature?: never;
} & (
  | { readonly extensions: { readonly "ports-and-adapters": true };
      readonly decisions: { readonly "ports-and-adapters-layout": "flat" | "directional" } }
  | { readonly extensions: { readonly "ports-and-adapters": false };
      readonly decisions: { readonly "ports-and-adapters-layout": null } }
);

export type ConfigurePortsAndAdaptersChangeRequest = ConfigurePackagePortsChangeRequest | {
  readonly kind: "configure-ports-and-adapters";
  readonly feature: string;
  readonly extensions?: Readonly<{ "ports-and-adapters": boolean }>;
  readonly scope: ApplicationChangeScope;
  readonly decisions?: Readonly<{ "ports-and-adapters-layout": "flat" | "directional" }>;
  readonly presets?: never;
  readonly policy?: never;
  readonly moves?: never;
  readonly testing?: never;
}

export interface ArchitectureChangeObservation {
  readonly portsAndAdapters?: PortAdapterGraph;
  readonly targetPortsAndAdapters?: PortAdapterGraph;
  readonly entries: readonly { readonly path: string; readonly kind: "file" | "directory" | "missing" | "other" | "blocked"; readonly fingerprint?: string; readonly code?: string }[];
  readonly imports: readonly {
    readonly path: string;
    readonly specifier: string;
    readonly position: number;
    readonly end?: number;
    readonly syntax?: string;
    readonly literalSyntax?: string;
    readonly sourceKind?: string;
    readonly referenceKind?: "module" | "path-sensitive" | "unsupported-path";
    readonly target: string | null;
    readonly status: "resolved" | "unresolved";
    readonly automatic: false;
  }[];
  readonly limitations: readonly { readonly code: string; readonly path?: string; readonly message?: string; readonly position?: number }[];
  readonly publicEntrypoints?: readonly string[];
  readonly publicEntrypointCandidates?: readonly string[];
  readonly satisfyingPublicEntrypoints?: readonly string[];
}

export interface ArchitectureValueChange<T> {
  readonly id: string;
  readonly before: T | null;
  readonly after: T | null;
}

export interface ArchitectureBoundaryShape {
  readonly path: string;
  readonly nodeId?: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module: string | null;
  readonly presence: ArchitectureNodePresence;
  readonly open: boolean;
  readonly allowFiles: boolean;
  readonly requirement: ArchitectureFileRequirement | null;
}

export interface ArchitectureChangeComparison<TComparison = unknown> {
  readonly apiVersion: "monoatlas.architecture-change/v3";
  readonly comparison: TComparison;
  readonly supported: boolean;
  readonly stateChange?: {
    readonly apiVersion: "monoatlas.state-change/v1";
    readonly before: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
    readonly after: readonly (ArchitectureStatePolicy & { readonly nodeId: string; readonly path: string; readonly kind: ArchitectureNodeKind; readonly role: string })[];
  };
  readonly change: ArchitectureContractChangeRequest;
  readonly scope: { readonly kind: "repository" | "feature" | "application" | "package"; readonly application?: string; readonly feature?: string; readonly packageId?: string; readonly path: string; readonly module: string };
  readonly targetContract: Readonly<Record<string, unknown>>;
  readonly choices: {
    readonly explicit: readonly { readonly field: string; readonly before: unknown; readonly after: unknown }[];
    readonly effective: readonly ArchitectureValueChange<ArchitectureDecisionRecord>[];
    readonly extensions: readonly ArchitectureValueChange<ArchitectureExtensionRecord>[];
    readonly presets: readonly { readonly module: string; readonly before: ArchitecturePresetRecord | null; readonly after: ArchitecturePresetRecord | null }[];
  };
  readonly boundaries: readonly { readonly path: string; readonly before: ArchitectureBoundaryShape | null; readonly after: ArchitectureBoundaryShape | null }[];
  readonly moduleBoundaries: { readonly before: readonly ArchitectureBoundaryShape[]; readonly after: readonly ArchitectureBoundaryShape[] };
  readonly policies: { readonly bindings: readonly ArchitectureValueChange<ArchitecturePolicyBinding>[]; readonly analysis: "not-run" };
  readonly portTransition?: ArchitecturePortTransitionPreview;
  readonly contractTransition?: ArchitectureContractTransition;
  readonly requirements: readonly ArchitectureSeedEntry[];
  readonly repositoryRequirements: readonly ArchitectureSeedEntry[];
  readonly observation: ArchitectureChangeObservation;
}

export interface ArchitectureTransitionLocation {
  readonly nodeId: string;
  readonly path: string;
  readonly kind: ArchitectureNodeKind;
  readonly role: string;
  readonly module: string;
  readonly responsibility: string | null;
  readonly presence: ArchitectureNodePresence;
}

export interface ArchitectureContractTransition {
  readonly apiVersion: "monoatlas.contract-transition/v1";
  readonly id: "ports-and-adapters" | "global-styles";
  readonly before: readonly ArchitectureTransitionLocation[];
  readonly after: readonly ArchitectureTransitionLocation[];
  readonly preservedFiles: readonly string[];
  readonly imports: ArchitectureChangeObservation["imports"];
  readonly analysis: "not-run";
  readonly tasks: readonly {
    readonly code: string;
    readonly message: string;
    readonly automatic: false;
    readonly path?: string;
    readonly files?: readonly string[];
    readonly relations?: readonly PortAdapterRelation[];
    readonly locations?: readonly (ArchitectureTransitionLocation & { readonly phase: "before" | "after" })[];
  }[];
}

export interface ArchitecturePortTransitionPreview {
  readonly relations: { readonly before: PortAdapterGraph; readonly targetAssessment: PortAdapterGraph };
  readonly apiVersion: "monoatlas.ports-and-adapters-transition-preview/v1";
  readonly direction: "off-to-on" | "on-to-off" | "flat-to-directional" | "directional-to-flat" | "unchanged";
  readonly targetEnabled: boolean;
  readonly targetContract: {
    readonly extension: { readonly id: "ports-and-adapters"; readonly enabled: boolean };
    readonly layout: "flat" | "directional" | null;
    readonly portsDirectory: string | null;
    readonly adaptersDirectory: string | null;
  };
  readonly boundaryChanges: readonly { readonly path: string; readonly before: ArchitectureBoundaryShape | null; readonly after: ArchitectureBoundaryShape | null }[];
  readonly policyChanges: readonly ArchitectureValueChange<ArchitecturePolicyBinding>[];
  readonly policyControls?: readonly { readonly field: string; readonly before: unknown; readonly after: unknown; readonly weakening: boolean; readonly reasons: readonly string[] }[];
  readonly observation: {
    readonly before: { readonly files: readonly string[]; readonly imports: ArchitectureChangeObservation["imports"] };
    readonly after: { readonly files: readonly string[]; readonly imports: ArchitectureChangeObservation["imports"] };
    readonly afterBasis: "current-filesystem-under-target-contract";
  };
  readonly preservedFiles: readonly string[];
}
