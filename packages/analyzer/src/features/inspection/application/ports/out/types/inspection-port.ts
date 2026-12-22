import type { RepositoryModelConfig } from "#src/features/architecture/index.js";

/** Repository facts requested by the inspection use cases. */
export interface InspectionRequest {
  readonly root: string;
  readonly target: string;
}

export interface PathObservation {
  readonly repositoryRoot: string;
  readonly absoluteTarget: string;
  readonly relativePath: string;
  readonly existence: { readonly exists: boolean; readonly kind: string };
}

export interface InspectionTargetObservation extends PathObservation {
  readonly directory: string;
  readonly parsed: RepositoryModelConfig;
  readonly ownerConfigurationVersion?: number;
  readonly configurationMounts?: readonly { readonly file: string; readonly keys: readonly (string | number)[] }[];
}

export type InspectPathPort = (input: InspectionRequest) => PathObservation;
export type InspectTargetPort = (input: InspectionRequest) => InspectionTargetObservation;
export type PackageDirectoryConfig = RepositoryModelConfig;
export type PackageDirectoriesPort = (repositoryRoot: string, config: PackageDirectoryConfig) => string[];

export interface ContextSourceFile {
  readonly path: string;
  readonly host?: string;
  readonly hosts?: readonly string[];
  readonly testOnly?: boolean;
}

export interface ContextDeclaration {
  readonly name: string;
  readonly qualifiedName: string;
  readonly containers: readonly string[];
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly kind: string;
  readonly exported: boolean;
  readonly defaultExport: boolean;
}

export interface ContextImporter {
  readonly path: string;
  readonly target?: string;
  readonly relatedTo?: string;
  readonly importedName: string | null;
  readonly exportedName?: string;
  readonly kind?: string;
  readonly host?: string;
  readonly resolutionStatus?: string;
  readonly evidence: string;
}

export interface ContextSourceLimitation {
  readonly code: string;
  readonly path?: string;
  readonly count?: number;
  readonly examples?: readonly unknown[];
  readonly message: string;
}

export interface ContextSourcesResult {
  readonly declarations: readonly ContextDeclaration[];
  readonly importers: readonly ContextImporter[];
  readonly tests: readonly ContextImporter[];
  readonly upstreamImporters: readonly ContextImporter[];
  readonly limitations: readonly ContextSourceLimitation[];
  readonly sourceFileCount: number;
  readonly sources?: readonly ContextSourceFile[];
}

export interface ContextResolution {
  readonly status: string;
  readonly target?: string;
  readonly sourceTarget?: string | null;
  readonly reason?: string | null;
}

interface ContextResolutionRequest {
  readonly path: string;
  readonly specifier: string;
  readonly kind: "type" | "value";
  readonly form: "import" | "require";
  readonly host: string;
  readonly testOnly: boolean;
}

export interface ContextSourceCache {
  readonly layout?: string;
  readonly common?: string;
  readonly modules?: ReadonlyMap<string, string>;
  readonly snapshot?: string;
  get?(namespace: string, key: string): unknown;
  put?(namespace: string, key: string, value: unknown): void;
}

interface WorkspaceProjectDiscovery {
  readonly projects: readonly unknown[];
  readonly errors: readonly unknown[];
  readonly observedPaths?: unknown;
}

export interface ContextSourcesRequest {
  readonly root: string;
  readonly target?: string | null;
  readonly symbol?: string | null;
  readonly files: readonly ContextSourceFile[];
  readonly resolve: (request: ContextResolutionRequest) => ContextResolution;
  readonly tests?: readonly (string | { readonly path: string; readonly [key: string]: unknown })[];
  readonly cache?: ContextSourceCache | null;
  readonly projects?: WorkspaceProjectDiscovery | null;
}

export type ContextSourcesPort = (input: ContextSourcesRequest) => ContextSourcesResult;
