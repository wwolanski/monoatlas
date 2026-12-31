import type {
  ArchitectureChangeObservation, ArchitectureInput, LibraryIntegrationDefinition, FastifyRuntimeOptions, RepositoryModelConfig,
  ServerArchitectureConfig, TestingSystemDeclaration,
} from "#src/features/architecture/index.js";
import type { compareArchitectureChange } from "#src/features/changes/application/change-comparison.js";
import type { ChangeOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangeIssue, PlanRequest } from "#src/features/changes/domain/change-plan.types.js";
import type { ChangePlanSelectionObservation } from "#src/features/changes/domain/change-plan.types.js";
import type { FastifyRouteInspection } from "#src/features/changes/domain/http-public-contract.types.js";

type Draft<T> = T extends object ? { -readonly [K in keyof T]: Draft<T[K]> } : T;
export type RepositoryDraft = Draft<RepositoryModelConfig> & {
  tooling: {
    alias: string; ignores: string[]; paths: { packages: string | null };
    typescript: { projects: string[]; manifest: string[]; lintProject?: string };
    tools: { typecheck: { projects: string[]; enabled: boolean }; eslint: { enabled: boolean }; knip: { enabled: boolean; config?: string } };
    rules: Record<string, unknown>; testing: { roots: { path: string; ownership: string }[]; client?: object };
    typeLocality: { ignoredPrefixes?: string[] };
  };
};
export type ServerDraft = Draft<ServerArchitectureConfig>;
export type PathState = { path: string; kind: string; fingerprint?: string; code?: string };
export type ChangeInput<T = PlanRequest> = { root?: string; change: T };
export type Move = { from: string; to: string };
interface FileInventory { parsed: unknown; authored?: unknown; files: ReadonlyMap<string, { source: string }> }
export interface Observation {
  entries: PathState[];
  imports: { path: string; line?: number; specifier?: string | null; target?: string | null; sourceTarget?: string | null }[];
  limitations: { code: string; message?: string; path?: string | null; specifier?: string | null }[];
  consumers?: string[];
  verification?: { commands: string[] };
  manager?: string | null;
  publicEntrypoints?: readonly string[];
}
export interface ReferencePlan {
  updates: { path: string; contents: string; importOrderChanged?: boolean; contentFingerprint?: string; sourceFingerprint?: string }[];
  entries: PathState[];
  blockers: ChangeIssue[];
  limitations?: ChangeIssue[];
}
interface DocumentUpdate { contents: string; changed: boolean; excluded?: boolean }
export interface FastifyProjection {
  imports: string[]; dependencies: Record<string, string>; setup: string[]; registrations: string[];
  testFixtures?: { rateLimit: string; environment: Record<string, string> };
}
export interface ServerUpdate {
  applicationId: string; workspace?: RepositoryModelConfig["workspaces"][string];
  previousArchitecture: ServerDraft; nextArchitecture: ServerDraft;
}
interface SeedFile { path: string; kind: string; content?: string }
interface ServerProject { entries: SeedFile[]; architecture: ServerDraft; config: unknown }
interface PathApi {
  join(...parts: string[]): string;
  dirname(file: string): string;
  extname(file: string): string;
  relative(from: string, to: string): string;
  normalize(file: string): string;
  isAbsolute(file: string): boolean;
  posix: Omit<PathApi, "posix">;
}
type ComparisonServices = Parameters<typeof compareArchitectureChange>[1];
export interface PlanningServices extends ComparisonServices {
  resolveConfigurationChoices(config: unknown, query: {
    readonly owner: { readonly kind: "application"; readonly id: string };
    readonly unit: { readonly kind: "feature" | "module"; readonly id: string };
  }): { readonly obligations: readonly {
    readonly extension: string;
    readonly active: boolean;
    readonly blockedBy: readonly string[];
    readonly obligation: {
      readonly kind: string;
      readonly evidence: string;
      readonly limits: string;
      readonly definitionRule?: string;
      readonly useRule?: string;
      readonly bindingRule?: string;
    };
  }[] };
  path: PathApi;
  resolveRepositoryRoot(root?: string): string;
  readText(root: string, file: string): string;
  listDirectory(root: string, directory: string): { name: string; isDirectory(): boolean; isFile(): boolean; isSymbolicLink(): boolean }[];
  loadConfigurationFiles(root: string): FileInventory;
  patchConfigurationFiles(configuration: FileInventory, target: unknown, scope?: "testingSystem"): { path: string; expected: string | null; contents: string | null }[];
  observeChangePath(root: string, relative: string): PathState;
  observeMonorepoChange(root: string, config: RepositoryModelConfig, request: { scope: object; change: object }): Observation & { consumers: string[] };
  observeArchitectureChange(root: string, config: object, comparison: object, proposed: object): Draft<ArchitectureChangeObservation>;
  catalogFingerprint(): string;
  contentFingerprint(contents: string): string;
  /** One effective observation for predicted write targets and its freshness digest. */
  observePlanSelection(root: string, currentConfig: RepositoryModelConfig, targetConfig: RepositoryModelConfig,
    operations: readonly ChangeOperation[]): ChangePlanSelectionObservation;
  assertSafeWriteTargets(root: string, targets: string[], options?: { allowMissingParents?: boolean }): void;
  writePlan(path: string, contents: string): void;
  planDestination(root: string | undefined, repositoryRoot: string, target: string): { absolute: string; relative: string };
  addNpmWorkspaceTarget(source: string, root: string): DocumentUpdate;
  addPnpmWorkspaceTarget(source: string, root: string): DocumentUpdate;
  addTypeScriptReference(source: string, file: string, packageRoot: string, repositoryRoot: string): DocumentUpdate;
  planMonorepoMigrationReferences(input: { root: string; parsed: RepositoryModelConfig; observation: Observation; moves: Move[] }): ReferencePlan;
  planMigrationReferences(input: { root: string; config: object; observation: object; moves: Move[] }): ReferencePlan;
  createClientTestingSeed(input: object, files: [], selection: object): { files: Record<string, string> };
  projectFastifyOptions(options: FastifyRuntimeOptions | null, settings?: { environmentExpression: string }): FastifyProjection;
  projectServerRuntimeRegistration(kind: string, root: string | undefined, declarations: object, architecture: ServerArchitectureConfig): { path: string; content?: string } | null;
  createServerSeedProject(design: object): ServerProject;
  createServerModuleSeed?(input: { root: string; unit: string; starters: boolean; architecture: ServerArchitectureConfig; template?: Partial<ServerArchitectureConfig["modules"][string]> }): {
    module: ServerArchitectureConfig["modules"][string]; entries: SeedFile[];
  };
  inspectFastifyRoutes(input: { root: string; applicationId: string }): FastifyRouteInspection;
  collectTestingInventory(input: { root: string; owners: readonly object[]; suites: TestingSystemDeclaration["suites"]; ignorePatterns: readonly string[] }): {
    files: { path: string; candidate?: boolean; discovered?: boolean; language: string }[];
    issues: { code: string; path?: string }[];
  };
  dependencyLiterals(file: string, contents: string): { dependencies: { specifier: string; sourceKind?: string }[]; unknown: ChangeIssue[] };
  repositoryLibraryIntegrations(input: { root: string; architecture: ArchitectureInput; paths?: object; respectGitignore?: boolean; ignores?: readonly string[] }): { activeFeatures: string[]; repositoryActive?: boolean; integration: LibraryIntegrationDefinition & { id: string } }[];
  findNearestPackageManifest(root: string, directory: string): { path: string | null; state: PathState | null; candidates: PathState[] };
  renderTestingGuide?(system: TestingSystemDeclaration): string;
}
