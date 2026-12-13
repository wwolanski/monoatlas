import type {
  ArchitectureSeedEntry, ArchitectureReferenceNode, ArchitectureOrigin, Applications, SeedPaths, SeedSelection,
  ReferenceArchitecture, ResolvedLibraryIntegration, ExplicitArchitecture, ServerArchitectureConfig,
  FastifyRuntimeOptions, RepositorySystemConfig, RepositoryModelConfig, SeedRuntime,
} from "#src/features/architecture/index.js";

export type Example = SeedSelection["examples"][number];
export type SeedNode = ArchitectureReferenceNode & { provenance: readonly ArchitectureOrigin[]; reason?: ArchitectureSeedEntry["reason"] };
export type SourceEntry = ArchitectureSeedEntry & { technical?: boolean };
export interface ClientDesign {
  paths: SeedPaths;
  applications: Applications;
  selection: SeedSelection;
  architecture: ExplicitArchitecture;
  featureNames: readonly string[];
  runtime: SeedRuntime;
}
export interface ExportedSource { path: string; exportName: string }
export interface ScopedSource extends ExportedSource { owner: string; bindingPath?: string | null }
export interface Binding {
  owner: string;
  exportName: string;
  key?: string;
  publicExports?: readonly ExportedSource[];
}
export interface TestSubject {
  owner: string;
  model: string;
  component: string;
  operation: string;
  stateScopes?: readonly ExportedSource[];
  stateScope?: ExportedSource | null;
}
export type FileMetadata = Pick<ArchitectureSeedEntry, "contentKind" | "required" | "presence" | "exampleSet" | "reason" | "provenance">;
export interface RuntimeContribution {
  entries?: readonly SourceEntry[];
  bindings?: readonly Binding[];
  providers?: readonly ExportedSource[];
  featureProviders?: readonly ScopedSource[];
  repositoryExamples?: readonly ExportedSource[];
  examples?: readonly ScopedSource[];
  entrypoints?: readonly string[];
  tooling?: {
    files?: Record<string, string>;
    fileMetadata?: Record<string, FileMetadata>;
    vitePlugin?: string;
    viteImport?: string;
    readme?: string;
  };
}
export type RuntimeAdapters = Record<string, (
  design: ClientDesign, references: readonly ReferenceArchitecture[], entries: readonly SourceEntry[],
  integrations: readonly ResolvedLibraryIntegration[], examples: readonly Example[], starters: boolean,
) => RuntimeContribution>;
export interface ServerDesign {
  applicationId: string;
  root: string;
  units: readonly string[];
  example: boolean;
  exposeHeadRoutes?: boolean;
}
export type RuntimeExports = { scheduled: readonly string[]; worker: readonly string[] };
export type Transport = NonNullable<RepositoryModelConfig["applications"][string]["transport"]>;
export type Operations = Readonly<Record<string, Omit<RepositorySystemConfig["operations"][string], "contract">>>;
export interface SystemDesign {
  applications: {
    api: { architecture: { fastify: { options: FastifyRuntimeOptions }; logging?: ServerArchitectureConfig["logging"] } };
    client: { transport: Transport };
  };
  modules: ServerArchitectureConfig["modules"];
  exposeHeadRoutes: boolean;
}
export interface SystemSelection {
  integrations: Record<"auth" | "cors" | "rateLimit" | "headers" | "multipart" | "openapi" | "logger", boolean>;
  persistence: string;
  http: string;
  httpOptions: FastifyRuntimeOptions;
  exposeHeadRoutes: boolean;
  exposeOpenApi: boolean;
  logging: ServerArchitectureConfig["logging"] | null;
}
export interface OwnerRef { kind: string; id: string; workspaceId: string }
export interface RenderedEntry {
  path: string;
  kind: string;
  content?: string;
  technical?: boolean;
  nodeId?: string;
  owner?: string;
  module?: string;
  role?: string;
  description?: string;
  contentKind?: string;
  repositoryOwners?: readonly OwnerRef[];
  reason?: { code: string; message: string };
}
export interface RenderedOwner extends OwnerRef {
  root: string;
  entries: readonly RenderedEntry[];
  profile?: string;
  packageDependencies?: readonly string[];
}
export interface Manifest {
  name: string;
  version?: string;
  private?: boolean;
  engines?: { node?: string };
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}
