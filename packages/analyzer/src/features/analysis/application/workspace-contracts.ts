import type { OperationCollectorFactory } from "#src/features/analysis/application/check-operation-contracts.js";
import type { ProviderOperation } from "#src/features/analysis/application/ports/out/workspace-providers.js";
import type { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.js";
import type { AnalysisOptions, AnalysisReport } from "#src/features/analysis/domain/run-options.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import type { mergeRuleRegistries } from "#src/features/rules/validation.js";

export type Rules = Readonly<Record<string, unknown>>;
export type WorkspaceScope = ReturnType<typeof resolveWorkspaceAnalysisScope>;
type ScopeInput = NonNullable<Parameters<typeof resolveWorkspaceAnalysisScope>[0]>;
type ScopeGraph = NonNullable<ScopeInput["graph"]>;
type ScopeInventory = NonNullable<ScopeInput["inventory"]>;
type Diagnostics = AnalysisReport["diagnostics"];
type Stage = { name: string; durationMs?: number };
type Registry = NonNullable<Parameters<typeof mergeRuleRegistries>[1]>;
export type RulesForPath = (filename: string, owner?: Owner | null) => Rules;

export interface WorkspaceConfig {
  model: RepositoryModel;
  tooling: { rules: Rules; tools: { output: { format: string } } };
  testingSystem?: object;
  configurationSources?: ReadonlyMap<string, unknown>;
}

export interface WorkspaceContext extends AnalysisOptions {
  root: string;
  command: AnalysisReport["command"];
  config: WorkspaceConfig;
  resolverContext?: object;
  extension?: { registry?: Registry } | null;
  extensionRegistry?: Registry;
  extensionPath?: string | null;
}

export interface WorkspaceProject {
  path: string;
  workspaceId: string;
  fileNames: string[];
  owner?: Owner;
}

export interface WorkspaceError {
  stage: string;
  message: string;
  code?: string;
  field?: string;
  workspaceId?: string;
  owner?: Owner | string;
  provider?: string;
  line?: number;
  column?: number;
}

type Issue = Omit<WorkspaceError, "stage"> & { stage?: string };

export interface WorkspaceUnknown {
  rule?: string;
  field?: string;
  path?: string;
  workspaceId?: string;
  fromWorkspaceId?: string;
  owner?: Owner;
  reason?: string;
  specifier?: string;
  host?: string;
  status?: string;
  dynamicLoadReview?: object;
  line?: number;
  column?: number;
  evidence?: unknown;
}

export type WorkspaceNode = ScopeInventory["nodes"][number] & {
  root: string;
  managed: boolean;
  owner?: Owner | null;
  manifestPath?: string;
  packagePolicy?: RepositoryModel["packages"][number]["policy"];
};

export interface WorkspaceInventory {
  nodes: WorkspaceNode[];
  files: { path: string; workspaceId: string; owner?: Owner }[];
  issues: Issue[];
  excluded: readonly (string | object)[];
  testSyntaxCache?: object;
}

interface ContractFacts {
  browserRoots?: { workspaceId: string }[];
  productionRoots?: { workspaceId: string }[];
  declarationEntries?: { workspaceId: string; target?: string; sourceTarget?: string }[];
  declarationEdges?: { surfaceWorkspaceId: string; path: string }[];
  typeLeaks?: { workspaceId: string; path: string }[];
  observedPaths?: string[];
}

export interface WorkspaceGraph {
  apiVersion?: string;
  status?: string;
  nodes: WorkspaceNode[];
  edges: (ScopeGraph["edges"][number] & { status: string; target?: string; installedManifest?: string })[];
  manifests?: ScopeGraph["manifests"];
  projects?: object[];
  typecheckProjects?: object;
  errors: WorkspaceError[];
  prerequisites: WorkspaceError[];
  unknown: WorkspaceUnknown[];
  packageContractFacts?: ContractFacts;
}

export interface WorkspaceRecord {
  executor: Executor & { project?: string };
  ruleId?: string;
  owner?: Owner | string | null;
  status: string;
  scope: { kind: string; paths: string[]; coverage: string; description: string; projects?: string[]; exceptions?: string[] };
  error?: { message: string; kind?: string };
}

interface Toolchain {
  providers: { name: string; project?: string; compatible?: boolean; status?: string; runtimeDependencies?: readonly unknown[] }[];
  errors?: Issue[];
}

interface Performance {
  apiVersion: "monoatlas.analysis-performance/v1";
  stages: Stage[];
  counts: Record<string, number>;
  inputFingerprint: string | null;
  memoryMetric: string;
  testSyntaxCache?: object[];
  resources?: NonNullable<AnalysisReport["performance"]>["resources"];
}

interface Coverage {
  apiVersion: "monoatlas.workspace-coverage/v1";
  repoWide: false;
  repositoryExecutors: WorkspaceRecord[];
  owners: { owner?: Owner | null; workspaceId: string; selected: boolean; status: string; declared: string[]; records: WorkspaceRecord[] }[];
  excluded: WorkspaceInventory["excluded"];
  description: string;
}

export interface WorkspaceReport extends AnalysisReport {
  execute?: never;
  finalize?: never;
  policy: { apiVersion: string; status: string; controls: { scope: {kind: string; id: string}; ruleId: string;
    enabled: boolean; severity: string | null; exceptions: string[] }[] };
  providerSummary: AnalysisReport["summary"];
  lintResults: object[];
  execution: { apiVersion: "monoatlas.execution/v2"; records: WorkspaceRecord[] };
  coverage: Coverage | null;
  configuration: { status: "resolved" | "invalid"; fingerprint: string | null };
  repository: RepositoryModel;
  workspace?: WorkspaceInventory;
  graph?: WorkspaceGraph;
  scope?: WorkspaceScope;
  toolchain?: Toolchain;
  errors: WorkspaceError[];
  unknown: WorkspaceUnknown[];
  performance: Performance;
  freshness: AnalysisReport["freshness"] & { observedFingerprint?: string; dependenciesFingerprint?: string;
    toolchainFingerprint?: string | null; observedToolchainFingerprint?: string | null };
  testing?: { apiVersion: string; status: string; capabilities: object; limitations: string[] };
  portsAndAdapters?: object;
  server?: object;
  system?: object;
}

export interface WorkspacePlan {
  execute(): Promise<void>;
  finalize(): WorkspaceReport;
}

interface Discovered extends WorkspaceContext {
  inventory: WorkspaceInventory;
}

interface ProjectContext extends Discovered {
  projects: WorkspaceProject[];
}

interface ProviderContext extends ProjectContext {
  graph: WorkspaceGraph;
  toolchain?: Toolchain;
  timeoutMs?: number;
  analysisScope: WorkspaceScope;
}

interface TestingContext {
  root: string;
  config: WorkspaceConfig;
  inventory: WorkspaceInventory;
  graph: WorkspaceGraph;
  scope: WorkspaceScope;
  cacheDirectory?: string | null;
  signal?: AbortSignal;
}

interface ProviderOutput {
  diagnostics: Diagnostics;
  errors: WorkspaceError[];
  execution: WorkspaceRecord[];
  limitations?: string[];
  unknown?: WorkspaceUnknown[];
  performance?: { stages: Stage[] };
  projects?: object | null;
  server?: object;
  system?: object;
}

interface TestingOutput {
  diagnostics: Diagnostics;
  records: WorkspaceRecord[];
  capabilities: object;
  limitations?: string[];
  unknown: WorkspaceUnknown[];
  errors?: Issue[];
  syntaxCache?: object;
}

export type WorkspaceProvider = ProviderOperation<ProviderContext, ProviderOutput>;
type ProviderResponse<T> = { error: Issue; output?: never } | { error?: never; output: T };
export type TestingResponse = ProviderResponse<TestingOutput>;
export type TestingReply = TestingResponse & { id: "testing-static"; performance?: Stage };
export type WorkspaceReply = TestingReply | (ProviderResponse<ProviderOutput> & { id: string; performance?: Stage });
export type WorkspaceTask = { id: string; context: ProviderContext | TestingContext };

interface Dispatch {
  tasks: WorkspaceTask[];
  execution?: WorkspaceContext["execution"];
  signal?: AbortSignal;
  identity?: string | null;
}

interface ProviderIdentity {
  scope: WorkspaceScope;
  dependencies?: string;
  toolchain?: Toolchain;
}

export interface PreparedProviders {
  execute(repository: () => void, extensions: (signal?: AbortSignal) => Promise<void>): Promise<WorkspaceReply[]>;
  record(report: WorkspaceReport, rawDiagnostics: Diagnostics): void;
}

export interface WorkspaceOperations {
  fingerprint(root: string, paths?: string[]): string;
  discover(context: WorkspaceContext): WorkspaceInventory;
  discoverProjects(context: Discovered): { projects: WorkspaceProject[]; errors: WorkspaceError[]; observedPaths?: string[] };
  observe(context: ProjectContext & { projectErrors: WorkspaceError[] }): WorkspaceGraph;
  evaluate(input: { graph: WorkspaceGraph; root: string; rulesForPath: RulesForPath }): Diagnostics;
  validateExtensionRegistry?(registry: Registry): void;
  createResolverContext?(): object;
  measure?<T>(name: string, operation: () => T, stages: Stage[]): T;
  evidenceFingerprint?(report: WorkspaceReport): string;
  describeToolchain?: (context: ProjectContext) => Toolchain;
  providerIdentity?(input: ProviderIdentity): string | null;
  prepareProviders?: (input: Dispatch & ProviderIdentity & { inventory: WorkspaceInventory; projects: WorkspaceProject[];
    before: string; inputUnchanged: () => boolean }) => PreparedProviders;
  runProviders?: (input: Dispatch) => Promise<WorkspaceReply[]>;
  runTesting?: ProviderOperation<TestingContext, TestingOutput>;
  runTools?: WorkspaceProvider;
  runClients?: WorkspaceProvider;
  runServers?: WorkspaceProvider;
  runSystem?: WorkspaceProvider;
  readCodeGraphGitignore?: (root: string) => string | null;
  createOperationCollector?: OperationCollectorFactory;
  runPackagePorts?: (input: Pick<ProjectContext, "root" | "config" | "projects" | "inventory" | "resolverContext"> &
    { graph: WorkspaceGraph; selected: boolean; scope: WorkspaceScope }) => ProviderOutput & { graph: object; unknown: WorkspaceUnknown[] };
  runExtensionChecks?: (input: Pick<WorkspaceContext, "root" | "config" | "extension" | "command" | "eslintArgs" | "signal">) =>
    ProviderOutput | Promise<ProviderOutput>;
  finish?(allowWrites: boolean, performance: Performance): boolean | "unknown";
  cleanupFailures?: Issue[];
}
