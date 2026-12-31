import type {
  ArchitectureNodeKind, ArchitectureStatePolicy, PolicyEffectApplicability, PolicyEffectInstance,
  ArchitectureOrigin, ArchitectureReferenceNode, DecisionArchitectureReferenceNode,
} from "#src/features/architecture/domain/model.types.js";
import type { RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";

export interface PortAdapterLocation {
  readonly file: string;
  readonly line?: number;
  readonly column?: number;
}

export interface PortAdapterSymbol {
  readonly repositoryOwner?: RepositoryOwner;
  readonly id: string;
  readonly owner: string;
  readonly file: string;
  readonly name: string;
  readonly responsibilities: readonly string[];
  readonly direction?: "in" | "out";
  readonly location: PortAdapterLocation;
  readonly provenance?: string;
}

export interface PortAdapterRelation {
  readonly kind: "declaration" | "use" | "implementation" | "composition" | "binding";
  readonly source: string;
  readonly target: string;
  readonly location: PortAdapterLocation;
  readonly provenance: string;
  readonly recognition: "recognized" | "declared";
}

/** A declaration in an owned port directory, including non-port types. */
export interface PortAdapterContract {
  readonly id: string;
  readonly owner: string;
  readonly file: string;
  readonly name: string;
  readonly direction?: "in" | "out";
  readonly location: PortAdapterLocation;
  readonly status: "operational" | "type-only" | "unknown";
  readonly operations: readonly string[];
  readonly reason?: string;
}

/** Source evidence for a port reference, import, invocation, or forwarded value. */
export interface PortAdapterUse {
  readonly owner: string;
  readonly port: string;
  readonly sourceSymbol?: string;
  readonly candidateSymbol?: string;
  readonly site: PortAdapterLocation;
  readonly kind: "type" | "import" | "invocation" | "forwarding";
  readonly context: "production" | "test" | "unknown";
  readonly status: "observed" | "unknown";
  readonly reason?: string;
}

export interface PortAdapterBinding {
  readonly owner: string;
  readonly composition: string;
  readonly operation: string;
  readonly entries?: readonly string[];
  readonly parameter: number;
  readonly dependency?: string;
  readonly ports: readonly string[];
  readonly location: PortAdapterLocation;
  readonly status: "bound" | "missing" | "mismatched" | "unknown";
  readonly candidates: readonly {
    readonly kind: "adapter" | "application" | "composition" | "forwarded";
    readonly symbolId: string;
    readonly location: PortAdapterLocation;
  }[];
  readonly reason?: string;
  readonly repositoryOwner?: {
    readonly kind: string;
    readonly applicationId?: string;
    readonly packageId?: string;
    readonly unitId?: string;
    readonly workspaceId?: string;
  };
}

export interface PortAdapterGraph {
  readonly apiVersion: "monoatlas.ports-and-adapters/v1";
  readonly status: "not-run" | "observed" | "unknown" | "error";
  readonly boundaries: readonly { readonly owner: string; readonly repositoryOwner?: RepositoryOwner; readonly nodeId: string; readonly path: string;
    readonly role: string; readonly responsibility: string; readonly direction?: "in" | "out";
    readonly provenance: readonly ArchitectureOrigin[] }[];
  readonly symbols: readonly PortAdapterSymbol[];
  readonly relations: readonly PortAdapterRelation[];
  readonly portContracts?: readonly PortAdapterContract[];
  readonly uses?: readonly PortAdapterUse[];
  readonly bindings?: readonly PortAdapterBinding[];
  readonly adapterPoints: readonly { readonly symbolId: string; readonly file: string; readonly name: string;
    readonly location: PortAdapterLocation; readonly status: "declared" | "missing" | "invalid" | "unknown";
    readonly ports: readonly string[]; readonly reason?: string;
    readonly owner?: string; readonly direction?: "in" | "out";
    readonly portBindings?: readonly { readonly id: string; readonly owner: string; readonly direction: "in" | "out" }[] }[];
  readonly unknown: readonly { readonly code?: string; readonly file?: string; readonly reason?: string;
    readonly message?: string; readonly line?: number; readonly column?: number; readonly location?: PortAdapterLocation }[];
}

export interface ImportBoundaryEndpoint {
  readonly type: string;
  readonly owner: string;
  readonly publicApi?: boolean;
}

export interface ImportBoundaryPolicy {
  readonly id: string;
  readonly ruleId: string;
  readonly description: string;
  readonly from: readonly string[];
  readonly to: readonly string[];
  readonly owner?: "same-feature" | "other-feature";
  readonly dependencyKind?: "export";
  readonly profileOnly?: boolean;
  readonly fromPublicApi?: boolean;
}

export interface ImportBoundaryCatalog {
  readonly version: 1;
  readonly policies: readonly ImportBoundaryPolicy[];
}

export interface ArchitectureImportContext extends ImportBoundaryEndpoint {
  readonly uiRole?: ArchitectureReferenceNode["uiRole"];
  readonly role?: string;
  readonly nodeId?: string;
  readonly module?: string;
  readonly responsibility?: string;
  readonly boundaryPath?: string;
  readonly statePolicy?: ArchitectureStatePolicy;
  readonly explicitPortApplicability?: PolicyEffectApplicability;
  readonly explicitPortBoundary?: string;
  readonly portAdapterApplicability?: Readonly<Record<string, PolicyEffectApplicability>>;
}

export interface ArchitectureImportExplicitPortPolicy {
  readonly effect: Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">;
  readonly reference: {
    readonly profile: "feature-layered";
    readonly version: 2;
    readonly nodes: readonly Pick<DecisionArchitectureReferenceNode, "nodeId" | "owner" | "path" | "role">[];
  };
  readonly node: Pick<ArchitectureReferenceNode, "owner" | "role" | "path">;
}

export interface ArchitectureImportPortAdapterPolicy {
  readonly effects: Readonly<Record<string, Pick<PolicyEffectInstance, "definitionId" | "owner" | "applicability">>>;
  readonly reference: {
    readonly profile: "feature-layered";
    readonly version: 2;
    readonly nodes: readonly Pick<DecisionArchitectureReferenceNode, "nodeId" | "owner" | "path" | "role" | "module" | "responsibility">[];
  };
}

/** Serializable resolved architecture, independent of rule execution settings. */
export interface ArchitectureImportModel {
  readonly apiVersion: "monoatlas.import-model/v1";
  readonly enforcement: "not-evaluated";
  readonly policies: readonly ImportBoundaryPolicy[];
  readonly explicitPortPolicies: Readonly<Record<string, ArchitectureImportExplicitPortPolicy>>;
  readonly portAdapterPolicies: Readonly<Record<string, ArchitectureImportPortAdapterPolicy>>;
  readonly sources: readonly string[];
  readonly nodes: readonly {
    readonly path: string;
    readonly kind: ArchitectureNodeKind;
    readonly sourceContexts: readonly ArchitectureImportContext[];
    readonly targetContexts: readonly ArchitectureImportContext[];
  }[];
}

export type ArchitectureImportStatus = "allowed" | "forbidden" | "conditional" | "partial" | "unavailable";

export interface ArchitectureImportTarget {
  readonly path: string;
  readonly status: ArchitectureImportStatus;
  readonly ruleIds: readonly string[];
  readonly reasons: readonly string[];
}

export interface ArchitectureImportProjection {
  readonly apiVersion: "monoatlas.import-projection/v1";
  readonly sourcePath: string;
  readonly available: boolean;
  readonly targets: readonly ArchitectureImportTarget[];
  readonly limitations: readonly string[];
}
