import type { ExplicitArchitecture, ClientTestingOptions, DecisionReferenceArchitecture, ArchitecturePolicyModel, ArchitectureNodeInspection, ArchitectureOptions, ArchitectureReferenceNode } from "#src/domain/architecture/model.js";

export type RepositoryOwner =
  | { readonly kind: "repository" }
  | { readonly kind: "application"; readonly applicationId: string; readonly workspaceId: string }
  | { readonly kind: "business-unit"; readonly applicationId: string; readonly unitId: string; readonly workspaceId: string }
  | { readonly kind: "package"; readonly packageId: string; readonly workspaceId: string };
export type RepositoryScope = { readonly kind: "repository" }
  | { readonly kind: "application"; readonly applicationId: string }
  | { readonly kind: "business-unit"; readonly applicationId: string; readonly unitId: string }
  | { readonly kind: "package"; readonly packageId: string };
export interface RepositoryWorkspace { readonly root: string; readonly manifest: string }
export interface RepositoryApplication {
  readonly workspaceId: string;
  readonly profile: { readonly id: "react-client" | "node-server"; readonly version: 1 };
  readonly units: readonly string[];
  readonly architecture: ExplicitArchitecture | null;
  readonly testing: Required<ClientTestingOptions> | null;
  readonly scaffolding: Readonly<Record<string, unknown>> | null;
  readonly rules: Readonly<Record<string, unknown>>;
}
export type PackageCapability = "browser" | "node" | "tooling";
export interface PackageContract {
  readonly kind: "contracts" | "pure" | "browser" | "node" | "tooling";
  readonly distribution: "source" | "publishable";
  readonly entries: Readonly<Record<string, {
    readonly source: string;
    readonly capabilities: readonly PackageCapability[];
    readonly kind: "runtime" | "types" | "asset" | "test-support" | "tooling";
  }>>;
}
export interface RepositoryPackage {
  readonly workspaceId: string;
  readonly name: string;
  readonly capabilities: readonly ("browser" | "node" | "tooling")[];
  readonly contract?: PackageContract;
  readonly policy: {
    readonly enabled: boolean; readonly layout: "flat" | "layered" | "auto";
    readonly layers: Readonly<Record<"domain" | "application" | "infrastructure" | "ui" | "composition", string>>;
    readonly sourceEntrypoints: readonly string[]; readonly allowedDependencies: readonly string[] | null;
    readonly enforcePublicImports: boolean; readonly typeLocality: boolean;
  };
}
export interface RepositoryModelConfig {
  readonly configVersion: 2;
  readonly catalogVersion: 1;
  readonly workspaces: Readonly<Record<string, RepositoryWorkspace>>;
  readonly applications: Readonly<Record<string, RepositoryApplication>>;
  readonly packages: Readonly<Record<string, RepositoryPackage>>;
  readonly unmanaged: Readonly<Record<string, { readonly workspaceId: string; readonly reason: string }>>;
  /** Explicit repository-relative executor inputs; they do not assign architecture owners. */
  readonly tooling: Readonly<Record<string, unknown>>;
}
export interface RepositoryBusinessUnit {
  readonly id: string; readonly kind: "feature" | "module"; readonly path: string; readonly owner: RepositoryOwner;
}
export interface ResolvedRepositoryApplication extends Omit<RepositoryApplication, "units"> {
  readonly id: string; readonly root: string; readonly owner: RepositoryOwner;
  readonly paths: Readonly<Record<"source" | "units" | "tests", string>>;
  readonly support: "architecture" | "contract-only";
  readonly unitKind: "feature" | "module";
  readonly roles: Readonly<Record<string, string>>;
  readonly units: readonly RepositoryBusinessUnit[];
}
export interface RepositoryModel {
  readonly apiVersion: "repoatlas.repository-model/v1";
  readonly configVersion: 2; readonly catalogVersion: 1; readonly fingerprint: string;
  readonly workspaces: RepositoryModelConfig["workspaces"];
  readonly applications: readonly ResolvedRepositoryApplication[];
  readonly packages: readonly (RepositoryPackage & { readonly id: string; readonly root: string; readonly owner: RepositoryOwner })[];
  readonly unmanaged: readonly { readonly id: string; readonly workspaceId: string; readonly root: string; readonly reason: string }[];
  readonly tooling: RepositoryModelConfig["tooling"];
  readonly analysis: { readonly status: "not-run" };
}
export interface RepositoryRuleApplication {
  readonly id: string; readonly ruleId: string; readonly applicability: string;
  readonly repositoryOwner: RepositoryOwner; readonly repositoryScope: RepositoryScope;
  readonly controls: { readonly enabled: boolean; readonly severity: string; readonly exceptions: readonly string[]; readonly options: Readonly<Record<string, unknown>> };
  readonly execution: { readonly status: "not-run" };
}
export interface RepositoryModelReference extends Omit<RepositoryModel, "applications"> {
  readonly packages: readonly (RepositoryModel["packages"][number] & { readonly ruleApplications: readonly RepositoryRuleApplication[] })[];
  readonly applications: readonly (ResolvedRepositoryApplication & {
    readonly references: readonly DecisionReferenceArchitecture[];
    readonly policy: ArchitecturePolicyModel | null;
    readonly ruleApplications: readonly RepositoryRuleApplication[];
  })[];
}
export interface RepositoryLocation {
  readonly status: "declared" | "contract-only" | "repository" | "unmanaged";
  readonly owner: RepositoryOwner | null; readonly scope: RepositoryScope;
  readonly applicationId: string | null; readonly packageId: string | null; readonly unitId: string | null;
  readonly role: string | null; readonly path: string;
  readonly workspaceId?: string; readonly reason?: string;
}
export interface RepositoryModelInspection extends RepositoryLocation {
  readonly apiVersion: "repoatlas.repository-path-inspection/v1";
  readonly fingerprint: string; readonly boundaryPath: string;
  readonly profile: RepositoryApplication["profile"] | null;
  readonly node: ArchitectureReferenceNode | null; readonly module: string | null;
  readonly context: ArchitectureNodeInspection | null; readonly options: ArchitectureOptions | null;
  readonly ruleApplications: readonly RepositoryRuleApplication[];
  readonly package?: { readonly status: "declared" | "undeclared"; readonly enabled: boolean;
    readonly capabilities: readonly PackageCapability[]; readonly contract: PackageContract | null;
    readonly layout: RepositoryPackage["policy"]["layout"]; readonly roles: Readonly<Record<string, string>>;
    readonly roleActivation: "unobserved" | "observed"; readonly analysis: { readonly status: "not-run" }; readonly coverage: null };
  readonly analysis: { readonly status: "not-run" }; readonly coverage: null;
}
export interface RepositoryDesign {
  readonly apiVersion: "repoatlas.repository-design/v1"; readonly catalogVersion: 1;
  readonly fingerprint: string; readonly config: RepositoryModelConfig;
}
export interface RepositoryModelIssue { readonly field: string; readonly code: string; readonly message: string; readonly hint?: string; readonly relatedFields?: readonly string[] }
