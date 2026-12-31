import type { ProviderOperation } from "#src/features/analysis/application/ports/out/workspace-providers-port.types.js";
import type { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { AnalysisOptions, AnalysisReport } from "#src/features/analysis/domain/run-options.types.js";
import type { ArchitectureAliasFact, AuthoredRepositoryConfigV4, RepositoryModel } from "#src/features/architecture/index.js";
import type { ConfigurationMount } from "#src/features/configuration/sources.js";
import type { RepositorySelection } from "#src/features/repository/selection.js";
import type { RuleControl } from "#src/features/rules/controls.js";
import type { defineRepoExtension, mergeRuleRegistries } from "#src/features/rules/validation.js";

export type Rules = Readonly<Record<string, unknown>>;
export type WorkspaceScope = ReturnType<typeof resolveWorkspaceAnalysisScope>;
type ScopeInput = NonNullable<Parameters<typeof resolveWorkspaceAnalysisScope>[0]>;
type ScopeGraph = NonNullable<ScopeInput["graph"]>;
type ScopeInventory = NonNullable<ScopeInput["inventory"]>;
type Diagnostics = AnalysisReport["diagnostics"];
export type Stage = { name: string; durationMs?: number; startedAtMs?: number; maxRssKiB?: number | null };
type Registry = NonNullable<Parameters<typeof mergeRuleRegistries>[1]>;
export type RulesForPath = (filename: string, owner?: Owner | null) => Rules;

export interface WorkspaceConfig {
  model: RepositoryModel;
  ownerConfigurationVersion?: number;
  tooling: {
    alias?: string;
    testing?: object;
    paths?: Record<string, string | null>;
    typescript?: { projects?: string[]; manifest?: string[]; lintProject?: string | null };
    ignores?: string[];
    respectGitignore?: boolean;
    typeLocality?: { ignoredPrefixes?: readonly string[] };
    rules: Rules;
    tools: {
      typecheck?: { projects?: string[]; enabled?: boolean };
      eslint?: { enabled: boolean };
      knip?: { enabled?: boolean; config?: string | null };
      output: { format: string };
    };
  };
  testingSystem?: RepositoryModel["testingSystem"];
  typeLocality?: { ignoredPrefixes?: readonly string[] };
  applications?: Record<string, { testing?: object | null }>;
  configurationSources?: ReadonlyMap<string, unknown>;
  configurationAuthored?: AuthoredRepositoryConfigV4;
  configurationMounts?: readonly ConfigurationMount[];
}

export interface WorkspaceContext extends AnalysisOptions {
  root: string;
  command: AnalysisReport["command"];
  config: WorkspaceConfig;
  resolverContext?: object;
  semanticPortTypes?: object;
  extension?: Partial<ReturnType<typeof defineRepoExtension>> | null;
  extensionRegistry?: Registry;
  extensionPath?: string | null;
}

export interface WorkspaceProject {
  path: string;
  workspaceId: string;
  fileNames: string[];
  files?: string[];
  options?: object;
  references?: string[];
  owner?: Owner;
}

export interface WorkspaceError {
  stage: string;
  message: string;
  code?: string;
  field?: string | null;
  workspaceId?: string;
  owner?: Owner | string;
  provider?: string;
  line?: number;
  column?: number;
}

type Issue = Omit<WorkspaceError, "stage"> & { stage?: string };

export interface WorkspaceUnknown {
  file?: string;
  repositoryOwner?: Owner;
  rule?: string;
  field?: string | null;
  path?: string | null;
  workspaceId?: string;
  fromWorkspaceId?: string;
  owner?: Owner | string | null;
  reason?: string | null;
  specifier?: string | null;
  host?: string;
  status?: string;
  dynamicLoadReview?: unknown;
  line?: number;
  column?: number;
  evidence?: unknown;
}

export type WorkspaceNode = ScopeInventory["nodes"][number] & {
  root: string;
  managed: boolean;
  owner?: Owner | null;
  manifest?: ScopeInventory["nodes"][number]["manifest"] & { peerDependencies?: Record<string, unknown> };
  manifestPath?: string | null;
  packageContract?: RepositoryModel["packages"][number]["contract"] | null;
  contract?: RepositoryModel["packages"][number]["contract"];
  packagePolicy?: RepositoryModel["packages"][number]["policy"] | null;
};

export interface WorkspaceInventory {
  directories?: readonly string[];
  assetFiles?: readonly string[];
  selection?: RepositorySelection["summary"];
  repositorySelection?: RepositorySelection;
  nodes: WorkspaceNode[];
  files: { path: string; workspaceId: string; owner?: Owner | null; toolingConfig?: boolean; testOnly?: boolean; host?: string }[];
  issues: Issue[];
  excluded: readonly (string | object)[];
  testSyntaxCache?: object;
}

interface ContractFacts {
  browserRoots?: { workspaceId: string }[];
  productionRoots?: { workspaceId: string }[];
  declarationEntries?: { workspaceId: string; target?: string | null; sourceTarget?: string | null }[];
  declarationEdges?: { surfaceWorkspaceId: string; path: string }[];
  typeLeaks?: { workspaceId: string; path: string }[];
  observedPaths?: string[];
}

export interface WorkspaceGraph {
  featureFiles?: readonly { path: string; workspaceId: string; moduleEntry?: boolean; hasNamedExport?: boolean }[];
  apiVersion?: string;
  status?: string;
  nodes: WorkspaceNode[];
  edges: (ScopeGraph["edges"][number] & { status: string; target?: string; sourceTarget?: string | null; importedNames?: string[] | null; installedManifest?: string })[];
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
  ruleApplicationId?: string;
  owner?: Owner | string | null;
  status: string;
  scope: { kind: string; paths: string[]; coverage: string; description: string; projects?: string[]; exceptions?: string[] };
  error?: { message: string; kind?: string } | string;
  evidence?: unknown;
}

interface Toolchain {
  providers: { name: string; project?: string; compatible?: boolean | null; status?: string; runtimeDependencies?: object }[];
  errors?: Issue[];
}

interface Performance {
  cache?: { freshnessCauses?: NonNullable<AnalysisReport["freshness"]["causes"]>[number]["kind"][] };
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
  selection?: WorkspaceInventory["selection"];
  description: string;
}

export interface WorkspaceReport extends AnalysisReport {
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
  testing?: { apiVersion: string; status: string; capabilities: object; limitations: TestingLimitation[] };
  portsAndAdapters?: object;
  server?: object;
  system?: object;
}

interface Discovered extends WorkspaceContext {
  inventory: WorkspaceInventory;
}

interface ProjectContext extends Discovered {
  projects: WorkspaceProject[];
}

export interface ProviderContext extends ProjectContext {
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

export interface ProviderOutput {
  diagnostics: Diagnostics;
  errors: WorkspaceError[];
  execution: WorkspaceRecord[];
  limitations?: AnalysisReport["limitations"];
  unknown?: WorkspaceUnknown[];
  performance?: { stages: Stage[] };
  projects?: object | null;
  server?: object;
  system?: object;
  styles?: AnalysisReport["styles"];
  styleEvidence?: AnalysisReport["styleEvidence"];
}

type TestingLimitation = string | { capability: string; path: string; reason: string; unknown?: boolean };

interface TestingOutput {
  diagnostics: Diagnostics;
  records: WorkspaceRecord[];
  capabilities: object;
  limitations?: TestingLimitation[];
  unknown: WorkspaceUnknown[];
  errors?: Issue[];
  syntaxCache?: object;
}

type WorkspaceProvider = ProviderOperation<ProviderContext, ProviderOutput>;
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
  semanticFingerprint?: string;
  scope: WorkspaceScope;
  dependencies?: string;
  toolchain?: Toolchain;
}

export interface PreparedProviders {
  execute(repository: () => void, extensions: (signal?: AbortSignal) => Promise<void>): Promise<WorkspaceReply[]>;
  record(report: WorkspaceReport, rawDiagnostics: Diagnostics): void;
}

export type OperationScope = Pick<WorkspaceScope, "full" | "selectedWorkspaceIds"> | { full: true };

interface OperationEntry {
  file: string;
  [option: string]: unknown;
}

export interface OperationTarget {
  empty?: boolean;
  entry: OperationEntry;
  ruleId: string;
  owner: Owner;
  controls: Rules;
  location?: { workspaceId?: string };
}

export interface OperationCheck extends OperationTarget {
  group: string;
  workspaceId: string;
  control: RuleControl;
  status: "not-selected" | "disabled" | "excepted" | "completed";
}

interface IssueLocation {
  line?: number;
  column?: number;
  evidence?: object;
}


export interface Unresolved extends IssueLocation {
  unknown: string;
}

interface AnchorFact {
  anchor: string;
  line: number;
  column: number;
  documentIndex?: number;
}

export interface ArchitectureYamlFacts {
  readonly kind: "architecture-yaml";
  readonly aliases: readonly ArchitectureAliasFact[];
  readonly positions: ReadonlyMap<string, { line: number; column: number }>;
}

type OperationFacts = Record<string, unknown> | AnchorFact[] | ArchitectureYamlFacts;
export type Observation = Unresolved | { facts: OperationFacts; unknown?: never };

export interface OperationInput {
  root: string;
  config: WorkspaceConfig;
  projects: WorkspaceProject[];
  inventory?: WorkspaceInventory;
  selected: boolean;
  scope: OperationScope;
}

export type OperationCollectorFactory = (
  input: Omit<OperationInput, "selected" | "scope"> & { entries: OperationEntry[] }
) => (check: OperationCheck) => Observation;

export interface LintFileObservationPort {
  resolveLintFile(root: string, file: string, ignores?: readonly string[]): string | null;
}

export interface WorkspaceOperations {
  fingerprint(root: string, paths?: string[]): string;
  discover(context: WorkspaceContext): WorkspaceInventory;
  resolveLintFile?: LintFileObservationPort["resolveLintFile"];
  observeSemanticPortTypes?(root: string, projects: WorkspaceProject[]): { types: object; fingerprint: string; paths: string[]; current(): boolean };
  discoverProjects(context: Discovered): { projects: WorkspaceProject[]; errors: WorkspaceError[]; observedPaths?: string[] };
  observe(context: ProjectContext & { projectErrors: WorkspaceError[] }): WorkspaceGraph;
  affectedPolicyContext?(context: WorkspaceContext): Pick<NonNullable<Parameters<typeof resolveWorkspaceAnalysisScope>[0]>, "relationships" | "additionalAffectedReasons">;
  evaluate(input: { graph: WorkspaceGraph; root: string; rulesForPath: RulesForPath }): Diagnostics;
  validateExtensionRegistry?(registry: ReturnType<typeof mergeRuleRegistries>): void;
  createResolverContext?(): NonNullable<WorkspaceContext["resolverContext"]>;
  measure?<T>(name: string, operation: () => T, stages: Stage[]): T;
  evidenceFingerprint?(report: WorkspaceReport): string;
  describeToolchain?: (context: ProjectContext) => Toolchain;
  providerIdentity?(input: ProviderIdentity): string | null;
  prepareProviders?: (input: Dispatch & ProviderIdentity & { context: WorkspaceContext; graph: WorkspaceGraph; inventory: WorkspaceInventory; projects: WorkspaceProject[];
    before: string; inputUnchanged: () => boolean }) => PreparedProviders;
  runProviders?: (input: Dispatch) => Promise<WorkspaceReply[]>;
  runTesting?: ProviderOperation<TestingContext, TestingOutput>;
  runTools?: WorkspaceProvider;
  runClients?: WorkspaceProvider;
  runServers?: WorkspaceProvider;
  runSystem?: WorkspaceProvider;
  readCodeGraphGitignore?: (root: string) => string | null;
  createOperationCollector?: OperationCollectorFactory;
  runOwnerChecks?: (context: ProviderContext) => ProviderOutput;
  runPackagePorts?: (input: Pick<ProjectContext, "root" | "config" | "projects" | "inventory" | "resolverContext" | "semanticPortTypes"> &
    { graph: WorkspaceGraph; selected: boolean; scope: WorkspaceScope }) => ProviderOutput & { graph: object; unknown: WorkspaceUnknown[] };
  runExtensionChecks?: (input: Pick<WorkspaceContext, "root" | "config" | "extension" | "command" | "eslintArgs" | "signal"> & { inventory?: WorkspaceInventory }) =>
    ProviderOutput | Promise<ProviderOutput>;
  finish?(allowWrites: boolean, performance: Performance): boolean | "unknown";
  cleanupFailures?: Issue[];
}
