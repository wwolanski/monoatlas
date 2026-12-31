import path from "node:path";

import { minimatch } from "minimatch";

import {
  isOwnerNativeCheckSelected,
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
  workspaceCommandFlags,
} from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceConfig, WorkspaceInventory, WorkspaceProject, WorkspaceRecord, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { workspaceLintFlags } from "#src/features/analysis/application/workspace-arguments.js";
import { lintChangedFiles } from "#src/features/analysis/composition/incremental-lint.js";
import type { LintGroups, PreviousLint } from "#src/features/analysis/composition/incremental-lint.types.js";
import { checkLibraryDependencies } from "#src/features/analysis/composition/operations/library-dependencies.js";
import { checkReactPlatform } from "#src/features/analysis/composition/operations/react-platform.js";
import { checkReferenceStructure } from "#src/features/analysis/composition/operations/reference-structure.js";
import { checkSourceDirectory } from "#src/features/analysis/composition/operations/source-directory.js";
import { compositionBindingEntries, evaluateCompositionEntries, portBindingRuleId } from "#src/features/analysis/composition/port-adapter-checks.js";
import { sourceLintInputs } from "#src/features/analysis/composition/source-lint-inputs.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import { checkWorkspacePortRealizationApplications } from "#src/features/analysis/composition/workspace-port-realization.js";
import { runWorkspaceTypeLocality } from "#src/features/analysis/composition/workspace-type-locality.js";
import type { Executor, Owner } from "#src/features/analysis/domain/evidence-plan.types.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import { attachUiPolicyExecutionRecords } from "#src/features/analysis/domain/ui-policy-execution.js";
import { checkStyles } from "#src/features/analysis/infrastructure/checks/styles.js";
import { lintProjectIndex } from "#src/features/analysis/infrastructure/eslint/lint-project-index.js";
import { createWorkspaceClientLintSession } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import {
  evaluatePortAdapterOperationContracts, featurePublicEntryPaths, portAdapterOperationBoundaries,
  providerCompatibilityIssue,
} from "#src/features/architecture/index.js";
import type { ArchitectureInput, ReferenceArchitecture, ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices, resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { deriveApplicationTestingRoots, isIgnoredPath } from "#src/features/configuration/index.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { classifyTestFile, ruleApplicationReferences } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { collectPortAdapterFacts, type SemanticPortTypes } from "#src/features/repository/typescript.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { executorProducer, lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type LocalReferences = NonNullable<Parameters<typeof runWorkspaceTypeLocality>[0]>["localReferences"];
type Application = ResolvedRepositoryApplication;
type PortRealizationApplication = ReturnType<typeof extensionRuleApplications>[number];
interface ClientAnalysis extends Pick<ProviderOutput, "diagnostics" | "errors"> {
  lintGroups?: LintGroups;
  execution: (Omit<WorkspaceRecord, "owner"> & { owner: Owner })[];
}
type ClientInput = Omit<ProviderContext, "projects" | "graph" | "toolchain" | "inventory" | "command" | "analysisScope"> & {
  inventory: Pick<WorkspaceInventory, "files"> & Partial<WorkspaceInventory>;
  command?: ProviderContext["command"];
  analysisScope?: WorkspaceScope;
  projects?: WorkspaceProject[];
  ownerWorkspaceIds?: string[];
  clientPart?: string;
  collectLintGroups?: boolean;
  previousLint?: PreviousLint;
  localReferences?: LocalReferences;
  toolchain?: Parameters<typeof providerCompatibilityIssue>[0];
};
type Testing = Parameters<typeof deriveApplicationTestingRoots>[1] & {
  filePatterns: string[]; externalPatterns: string[]; supportPatterns: string[];
};
interface Tooling {
  paths?: { packages?: string; tsconfig?: string };
  alias: string;
  ignores?: string[];
  testing: Testing;
  typescript: { manifest: string[]; projects?: readonly string[] };
  typeLocality?: { ignoredPrefixes?: string[] };
  tools: { eslint: { enabled: boolean }; typecheck?: { projects?: readonly string[] } };
  rules: Record<string, unknown>;
}
interface ProjectedClientConfig extends Pick<Tooling, "alias" | "typescript" | "testing" | "tools" | "rules"> {
  respectGitignore?: boolean;
  root: string;
  repositoryRoot: string;
  architecture: ArchitectureInput | null;
  paths: { source: string; features: string | null; packages: string | null; tests: string | null; tsconfig: string | null };
  ignores: string[];
  typeLocality: { ignoredPrefixes: string[] };
  packagePolicy: { enabled: false; defaultLayout: "flat"; packages: Record<string, never> };
  ownerRoot: string;
  ownerRootRelative: string;
  owner: Application["owner"];
}
type ScopedConfig = ReturnType<typeof toClientScopedConfig> & {
  semanticPortTypes?: SemanticPortTypes;
  moduleResolutionProjects?: { path: string; fileNames: string[] }[];
};
type CheckExecutor = Executor & { ruleId?: string };
type StageEvidence = { paths: string[]; coverage: string; status?: ExecutionRecord["status"];
  markerAudit?: { paths: string[]; coverage: string }; starterAudit?: { paths: string[]; coverage: string } };
type Evidence = Record<string, StageEvidence>;
type Reference = ReferenceArchitecture & { applicationId: string };
type Diagnostic = ReturnType<typeof createDiagnostic>;
interface StageContext {
  localReferences?: LocalReferences;
  root: string;
  repositoryRoot: string;
  config: ScopedConfig;
  projects: WorkspaceProject[];
  files?: string[];
  executors?: CheckExecutor[];
  eligibleFiles: string[];
  requiredFiles: string[];
  resolverContext: ReturnType<typeof createResolverContext>;
  portReferences: Reference[];
  portRealizationApplications?: PortRealizationApplication[];
  portRealizationExecution?: WorkspaceRecord[];
  portRealizationFullCheck?: boolean;
  resolveTypeSpecifier?: NonNullable<Parameters<typeof collectPortAdapterFacts>[0]>["resolveTypeSpecifier"];
}
interface RecordInput {
  executor: CheckExecutor; ruleId?: string; ruleApplicationId?: string; application: Application; status: ExecutionRecord["status"];
  paths?: string[]; coverage?: string; description: string; error?: string;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const SOURCE_EXTENSIONS = new Set([".cjs", ".cts", ".js", ".jsx", ".mjs", ".mts", ".ts", ".tsx"]);
const TYPESCRIPT_EXTENSIONS = new Set([".cts", ".mts", ".ts", ".tsx"]);
const ruleDefinitions = new Map(collectRuleDefinitions(lintMessageRegistry).map(({ definition }) => [definition.code, definition]));
const relative = (root: string, target: string) => path.relative(root, target).split(path.sep).join("/");
const inside = (parent: string, child: string) => parent === child || child.startsWith(`${parent}${path.sep}`);

function selectedApplications(applications: readonly Application[], analysisScope?: WorkspaceScope) {
  if (!analysisScope || analysisScope.full) return applications;
  const selected = new Set(analysisScope.selectedWorkspaceIds ?? []);
  return applications.filter((app) => selected.has(app.workspaceId));
}

function asObject<T extends object>(value: T | null | undefined): Partial<T> {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function rebasePattern(pattern: string, ownerRoot: string) {
  if (pattern === ownerRoot) return ".";
  if (pattern.startsWith(`${ownerRoot}/`)) return pattern.slice(ownerRoot.length + 1);
  return pattern;
}

/** Build the private owner context consumed by client checkers and ESLint. */
export function projectWorkspaceClientConfig({ root, config, application }: { root: string; config: WorkspaceConfig; application: Application }): ProjectedClientConfig {
  const model = config?.model ?? config;
  const tooling = asObject(config?.tooling ?? model?.tooling) as Tooling & WorkspaceConfig["tooling"];
  const repositoryRoot = path.resolve(root);
  const ownerRoot = path.resolve(repositoryRoot, application.root);
  const ownerRootRelative = relative(repositoryRoot, ownerRoot) || ".";
  if (ownerRootRelative.startsWith("../")) throw new TypeError(`Application ${application.id} escapes the repository boundary.`);
  const paths = { source: application.paths?.source, features: application.paths?.units ?? null,
    packages: tooling.paths?.packages ?? null, tests: application.paths?.tests ?? null, tsconfig: tooling.paths?.tsconfig ?? null };
  const testingPolicy = { ...tooling.testing, packages: null };
  const testing = deriveApplicationTestingRoots(paths, testingPolicy, application, config?.applications) as Testing;
  return {
    root: repositoryRoot,
    repositoryRoot,
    architecture: (application.architecture ?? null) as ArchitectureInput | null,
    paths,
    alias: tooling.alias,
    ignores: tooling.ignores ?? [],
    respectGitignore: tooling.respectGitignore,
    typescript: asObject(tooling.typescript) as Tooling["typescript"],
    typeLocality: { ...asObject(tooling.typeLocality),
      ignoredPrefixes: (tooling.typeLocality?.ignoredPrefixes ?? []).map((pattern) => rebasePattern(pattern, ownerRootRelative)) },
    packagePolicy: { enabled: false, defaultLayout: "flat", packages: {} },
    testing,
    tools: asObject(tooling.tools) as Tooling["tools"],
    rules: { ...asObject(tooling.rules), ...asObject(application.rules) },
    ownerRoot,
    ownerRootRelative,
    owner: structuredClone(application.owner),
  };
}

function toClientScopedConfig(config: ProjectedClientConfig, application: Application) {
  const root = config.ownerRoot;
  const paths = Object.fromEntries(Object.entries(config.paths).map(([key, value]) => [
    key, typeof value === "string" && value.startsWith(`${config.ownerRootRelative}/`)
      ? value.slice(config.ownerRootRelative.length + 1) : value,
  ])) as typeof config.paths;
  const rules = Object.fromEntries(Object.entries(config.rules).map(([ruleId, value]): [string, unknown] => {
    const control = value as boolean | Partial<ReturnType<typeof getRuleControl>>;
    if (typeof control === "boolean") return [ruleId, control];
    const exceptions = control.exceptions?.map((pattern) => rebasePattern(pattern, config.ownerRootRelative));
    const options = { ...control.options };
    if (ruleId === "STRUCTURE-001" && typeof options.directory === "string") {
      options.directory = rebasePattern(options.directory, config.ownerRootRelative);
    }
    return [ruleId, { ...control, ...(exceptions ? { exceptions } : {}), options }];
  }));
  return { ...config, root, applications: null, paths, rules,
    ignores: config.ignores.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
    typescript: { ...config.typescript, manifest: config.typescript.manifest.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)) },
    testing: {
      ...config.testing,
      packages: null,
      roots: config.testing.roots.map((entry) => ({ ...entry, path: rebasePattern(entry.path, config.ownerRootRelative) })),
      filePatterns: config.testing.filePatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
      externalPatterns: config.testing.externalPatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
      supportPatterns: config.testing.supportPatterns.map((pattern) => rebasePattern(pattern, config.ownerRootRelative)),
    },
    owner: structuredClone(application.owner),
  };
}

function ownerFiles({ root, ownerRoot, application, inventory }: { root: string; ownerRoot: string; application: Application; inventory: Pick<WorkspaceInventory, "files"> }) {
  const files = [];
  for (const file of inventory.files ?? []) {
    if (file.owner?.applicationId !== application.id) continue;
    if (!new Set(["application", "business-unit"]).has(file.owner.kind)) continue;
    if (file.owner.workspaceId && file.owner.workspaceId !== application.workspaceId) continue;
    const absolute = path.resolve(root, file.path);
    if (!inside(ownerRoot, absolute) || !SOURCE_EXTENSIONS.has(path.extname(absolute).toLowerCase())) continue;
    files.push(absolute);
  }
  return [...new Set(files)].sort();
}

function ownedProjects({ root, ownerRoot, application, projects }: { root: string; ownerRoot: string; application: Application; projects: WorkspaceProject[] }) {
  return projects.filter((project) => {
    const projectRoot = path.resolve(root, project.path);
    return (project.owner?.applicationId === application.id || project.workspaceId === application.workspaceId) &&
      inside(ownerRoot, projectRoot);
  }).sort((left, right) => left.path.localeCompare(right.path));
}

function projectFileNames(project: WorkspaceProject) {
  return project.fileNames ?? project.files ?? [];
}

function matchesManifest(repositoryRoot: string, file: string, patterns: string[]) {
  const relativeFile = relative(repositoryRoot, file);
  return patterns.some((pattern) => minimatch(relativeFile, pattern, { dot: true }));
}

function record({ executor, ruleId, ruleApplicationId, application, status, paths = [], coverage = "unknown", description, error }: RecordInput) {
  return {
    ...createExecutionRecord({ executor, ruleId, ruleApplicationId, status,
      scope: { kind: "paths", paths, coverage: coverage === "observed" ? coverage : "unknown", description }, ...(error ? { error } : {}) }),
    owner: structuredClone(application.owner),
  };
}

function attachUiPolicyExecution({ application, policies, files, execution, repositoryRoot }: {
  application: Application;
  policies: ReturnType<typeof resolveUiPolicies>["applications"];
  files: readonly string[];
  execution: WorkspaceRecord[];
  repositoryRoot: string;
}) {
  const ownerIdentity = { kind: "application" as const, applicationId: application.id };
  const ownerStatus = [...execution].reverse().find((entry) => entry.executor?.provider === "eslint" && entry.owner &&
    typeof entry.owner === "object" && "applicationId" in entry.owner && entry.owner.applicationId === application.id)?.status;
  const linked = attachUiPolicyExecutionRecords({ records: execution, policies,
    owner: application.owner ?? { kind: "application", applicationId: application.id, workspaceId: application.workspaceId }, ownerIdentity,
    files, root: repositoryRoot, ownerStatus,
    executorForRule: (ruleId) => ruleDefinitions.get(ruleId)?.executors.find(({ provider, integration }) =>
      provider === "oxlint" && integration === "native") });
  execution.splice(0, execution.length, ...linked);
}

function cleanExecutor({ control, ...executor }: CheckExecutor & {control: unknown}) {
  void control;
  return executor;
}

function typeLocalityDiagnostics(config: ScopedConfig, projects: WorkspaceProject[], evidence: Evidence, repositoryRoot: string, eligibleFiles: string[], requiredFiles: string[], portReferences: Reference[], localReferences: LocalReferences) {
  return runWorkspaceTypeLocality({ root: config.root, repositoryRoot, config, projects, eligibleFiles,
    requiredFiles, localReferences,
    sourceRoots: [config.paths.source, config.paths.packages].filter((path): path is string => !!path),
    featuresRoot: config.paths.features, packagesRoot: config.paths.packages, portReferences, evidence }).diagnostics;
}

function providerForStage(stageId: string, context: StageContext, evidence: Evidence) {
  const { root, repositoryRoot, config } = context;
  switch (stageId) {
    case "react-platform":
      return checkReactPlatform({ root, repositoryRoot, paths: config.paths, ruleControls: config.rules });
    case "reference-structure":
      return checkReferenceStructure(config, { onEvidence: (detail: StageEvidence) => { evidence.reference = detail; } });
    case "type-locality":
      return typeLocalityDiagnostics(config, context.projects, evidence, repositoryRoot, context.eligibleFiles, context.requiredFiles, context.portReferences, context.localReferences);
    case "port-adapter-bindings":
      return portAdapterBindingDiagnostics(context, evidence);
    case "style-policy":
      return checkStyles(config, { onEvidence: ({ ruleId, paths, coverage }) => { evidence[ruleId] = { paths, coverage }; } });
    case "source-directory":
      return checkSourceDirectory({ root, defaultDirectory: config.paths.source, ruleControls: config.rules });
    case "library-dependencies":
      return checkLibraryDependencies(config);
    default:
      throw new TypeError(`Unsupported client provider stage ${stageId}.`);
  }
}

function portAdapterBindingDiagnostics({ repositoryRoot, config, files = [], portReferences, resolverContext, resolveTypeSpecifier,
  portRealizationApplications = [], portRealizationExecution = [], portRealizationFullCheck = false, executors = [] }: StageContext, evidence: Evidence) {
  const references = portReferences.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.adapters-dir"))
    .map((reference) => {
      const feature = reference.nodes.find(({ role }) => role === "feature");
      const publicEntry = reference.nodes.find(({ nodeId }) => nodeId === "feature.public-entry");
      if (!feature || !publicEntry || !reference.nodes.some(({ nodeId }) => nodeId === "feature.ports-in-dir")) return reference;
      const publicPaths = featurePublicEntryPaths(feature.path, getRuleControl(config.rules, "BOUNDARY-007").options.entrypoints as string[] | undefined);
      return { ...reference, nodes: [...reference.nodes.filter((node) => node !== publicEntry),
        ...publicPaths.map((file) => ({ ...publicEntry, path: file }))] };
    });
  const directional = references.filter((reference) => reference.nodes.some((node) => node.nodeId === "feature.ports-in-dir"));
  const { boundaries, entries } = compositionBindingEntries(references, getRuleControl(config.rules, portBindingRuleId).options?.entries ?? []);
  const pathsForRule = (ruleId: string) => {
    if (ruleId === portBindingRuleId) return entries.map(({ file }) => file);
    const targets = directional.flatMap((reference) => reference.nodes)
      .filter(({ nodeId }) => nodeId === portAdapterOperationBoundaries[ruleId as keyof typeof portAdapterOperationBoundaries]).map(({ path: target }) => target);
    return files.map((file) => relative(repositoryRoot, file)).filter((file) => targets.some((target) => inside(target, file)));
  };
  const activePaths = new Map<string, Set<string>>();
  for (const { ruleId } of executors) {
    if (!ruleId || executors.some((executor) => executor.rule === "port-realization" && executor.ruleId === ruleId)) continue;
    const paths = [...new Set(pathsForRule(ruleId))].sort();
    const active = paths.filter((file) =>
      isRuleEnabled(config.rules, ruleId, path.resolve(repositoryRoot, file), { root: config.ownerRoot }));
    evidence[ruleId] = { paths, coverage: "observed", status: !paths.length ? "not-applicable" : !active.length ? "excepted" : "completed" };
    if (active.length) activePaths.set(ruleId, new Set(active));
  }
  if (!activePaths.size && !portRealizationApplications.length) return [];

  const graph = { ...collectPortAdapterFacts({
    root: repositoryRoot, settings: { ...config, root: repositoryRoot, resolverContext }, semanticPortTypes: config.semanticPortTypes, references, files, contractFiles: files, resolveTypeSpecifier,
  }), boundaries };
  const operationResults = evaluatePortAdapterOperationContracts(graph.contracts);
  const bindingEntries = entries.filter(({ file }) => activePaths.get(portBindingRuleId)?.has(file));
  const bindingResults = bindingEntries.length ? references.map((reference) =>
    evaluateCompositionEntries(graph, reference.nodes.find((node) => node.role === "feature")?.owner, bindingEntries)) : [];
  for (const item of operationResults.unknown) {
    if (activePaths.get(item.ruleId)?.has(item.file)) evidence[item.ruleId].coverage = "unknown";
  }
  if (bindingResults.some(({ unknown }) => unknown.length)) evidence[portBindingRuleId].coverage = "unknown";
  const realization = checkWorkspacePortRealizationApplications({ graph, applications: portRealizationApplications,
    boundary063Entries: entries, fullCheck: portRealizationFullCheck });
  for (const item of realization.execution) {
    if (item.ruleId) evidence[item.ruleId] = { paths: item.scope.paths, coverage: item.scope.coverage, status: item.status as ExecutionRecord["status"] };
    portRealizationExecution.push(item);
  }
  const nativeFindings = [...operationResults.findings, ...bindingResults.flatMap(({ findings }) => findings)]
    .filter(({ ruleId, path: file }) => activePaths.get(ruleId)?.has(file))
    .map((finding) => {
      const { ruleId, path: file, line, column, details } = finding;
      const definition = ruleDefinitions.get(ruleId)!;
      return createDiagnostic({
        ruleId,
        capability: definition.capability ?? "architecture.ports",
        provider: { id: "monoatlas", rule: executors.find((executor) => executor.ruleId === ruleId)!.rule, version: "1" },
        severity: (("severity" in finding && finding.severity) || getRuleControl(config.rules, ruleId).severity || definition.defaultSeverity),
        certainty: definition.certainty as Diagnostic["certainty"],
        location: { file: path.resolve(repositoryRoot, file), line, column },
        message: `${details} ${definition.fix}`,
        evidence: finding,
        fix: { available: false, automatic: false },
      });
    });
  const realizationDiagnostics = realization.diagnostics.map((diagnostic) => diagnostic.location?.file
    ? { ...diagnostic, location: { ...diagnostic.location, file: path.resolve(repositoryRoot, diagnostic.location.file) } }
    : diagnostic);
  return [...nativeFindings, ...realizationDiagnostics];
}

function stageScope(stageId: string, executor: CheckExecutor, evidence: Evidence): StageEvidence {
  const ruleEvidence = executor.ruleId ? evidence[executor.ruleId] : null;
  if (ruleEvidence && Array.isArray(ruleEvidence.paths) && ["observed", "unknown"].includes(ruleEvidence.coverage)) {
    return { paths: ruleEvidence.paths, coverage: ruleEvidence.coverage, status: ruleEvidence.status };
  }
  if (stageId === "reference-structure" && executor.ruleId === "STRUCTURE-014" && evidence.reference?.markerAudit) {
    return evidence.reference.markerAudit;
  }
  if (stageId === "reference-structure" && executor.ruleId === "DEAD-006" && evidence.reference?.starterAudit) {
    return evidence.reference.starterAudit;
  }
  if (stageId === "reference-structure" && evidence.reference) {
    return { paths: evidence.reference.paths, coverage: evidence.reference.coverage };
  }
  return { paths: [], coverage: "unknown" };
}

function rebaseDiagnostic(diagnostic: Diagnostic, ownerRoot: string, ownerRootRelative: string) {
  if (!diagnostic.location?.file) return diagnostic;
  const file = path.isAbsolute(diagnostic.location.file)
    ? relative(ownerRoot, diagnostic.location.file)
    : diagnostic.location.file.split(path.sep).join("/");
  const prefix = ownerRootRelative === "." ? "" : `${ownerRootRelative}/`;
  const repositoryFile = `${prefix}${file}`;
  const rebased = { ...diagnostic, location: { ...diagnostic.location, file: repositoryFile } };
  const evidence = diagnostic.evidence;
  if (!evidence || typeof evidence !== "object") return rebased;
  if (diagnostic.ruleId === "STRUCTURE-003") return { ...rebased, evidence: { ...evidence, path: repositoryFile } };
  if (diagnostic.ruleId === "STRUCTURE-005") return { ...rebased, evidence: { ...evidence, expectedPath: repositoryFile } };
  return rebased;
}

function unsupportedEslintArgs(eslintArgs: string[]) {
  const internal = new Set(["--checks-only", "--eslint-only", "--fix"]);
  return workspaceLintFlags(eslintArgs).filter((argument) => !internal.has(argument));
}

/** Execute client-owned native architecture checks and MonoAtlas ESLint rules.
 */
export async function runWorkspaceClientAnalysis({
  root,
  config,
  inventory,
  analysisScope,
  ownerWorkspaceIds,
  clientPart = "all",
  collectLintGroups, previousLint, localReferences,
  command = "check",
  eslintArgs = [],
  resolverContext = createResolverContext(),
  semanticPortTypes,
  write = () => {},
  writeOutput = () => {},
  projects = [],
  timeoutMs = DEFAULT_TIMEOUT_MS,
  toolchain,
  extensionPath,
}: ClientInput): Promise<ClientAnalysis> {
  void writeOutput;
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Client analysis requires a repository root and resolved inventory files.");
  }
  if (!new Set(["all", "native", "lint"]).has(clientPart)) {
    throw new TypeError(`Unsupported client analysis part ${clientPart}.`);
  }
  const repositoryRoot = path.resolve(root);
  const model = config?.model ?? config;
  const applications = selectedApplications(Array.isArray(model?.applications) ? model.applications : [], analysisScope);
  const realizationApplications = Array.isArray(model?.applications)
    ? extensionRuleApplications(model, projectOwnerArchitectureChoices({ applications: model.applications, packages: model.packages ?? [], config }))
      .filter(({ extension }) => extension === "ports-and-adapters") : [];
  const batchOwners = ownerWorkspaceIds && new Set(ownerWorkspaceIds);
  const diagnostics = [];
  const errors = [];
  const execution = [];
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  let portReferences: Reference[] | undefined;
  let workspaceResolver: ReturnType<typeof createWorkspaceResolver> | undefined;

  const lintGroups: LintGroups = new Map();
  const runsNative = clientPart !== "lint";
  const runsLint = clientPart !== "native";
  const sourceLint = runsLint && config.model?.apiVersion === "monoatlas.repository-model/v1" ? sourceLintInputs(config.model, inventory.files, inventory.directories) : undefined;
  const uiPolicyApplications = config.model ? resolveUiPolicies(config.model).applications : [];
  const lintSession = runsLint ? createWorkspaceClientLintSession({ root: repositoryRoot, config,
    uiPolicyApplications, semanticPortTypes: semanticPortTypes as SemanticPortTypes | undefined, timeoutMs: timeout }) : null;
  try {
  for (const application of applications.filter((entry) => entry.profile?.id === "react-client")) {
    if (batchOwners && !batchOwners.has(application.workspaceId)) continue;
    const ownerRoot = path.resolve(repositoryRoot, application.root);
    const owner = application.owner ?? { kind: "application", applicationId: application.id, workspaceId: application.workspaceId };
    let clientConfig;
    try {
    clientConfig = projectWorkspaceClientConfig({ root: repositoryRoot, config, application: { ...application, owner } });
    } catch (error) {
      if (!runsNative) continue;
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "client-analysis", message, owner });
      execution.push(record({ executor: { provider: "monoatlas", integration: "native", rule: "client-analysis" },
        application: { ...application, owner }, status: "failed", description: "Application settings could not be projected to the private owner analysis context.", error: message }));
      continue;
    }

    const scopedConfig: ScopedConfig = toClientScopedConfig(clientConfig, { ...application, owner });

    const ownerInventory = { files: (inventory.files ?? []).filter((file) =>
      file.owner?.applicationId === application.id && ["application", "business-unit"].includes(file.owner.kind)) };
    const clientFiles = ownerFiles({ root: repositoryRoot, ownerRoot, application, inventory: ownerInventory });
    const appProjects = ownedProjects({ root: repositoryRoot, ownerRoot, application, projects });
    scopedConfig.semanticPortTypes = semanticPortTypes as SemanticPortTypes | undefined;
    scopedConfig.moduleResolutionProjects = appProjects.map((project) => ({ path: path.resolve(repositoryRoot, project.path),
      fileNames: projectFileNames(project).map((file) => path.resolve(repositoryRoot, file)) }));
    const clientFileSet = new Set(clientFiles.map((file) => path.resolve(repositoryRoot, file)));
    const sourceRoot = path.resolve(repositoryRoot, application.paths?.source ?? application.root);
    const typeSourceFiles = clientFiles.filter((file) => inside(sourceRoot, file) &&
      TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
    const eligibleTypeFiles = [...new Set(appProjects.flatMap(projectFileNames)
      .map((file) => path.resolve(repositoryRoot, file)).filter((file) => clientFileSet.has(file)))];
    const nativeSelected = runsNative && isOwnerNativeCheckSelected(command, eslintArgs);
    const typeLocalitySelected = runsNative && isRepositoryNativeCheckSelected(command, eslintArgs);
    const eslintSelected = runsLint && selectWorkspaceTools(command, eslintArgs).has("eslint");
    const portRealizationStage = analysisStages.find(({ id }) => id === "port-realization");
    const stages = analysisStages.filter(({ id }) => id !== "port-realization").map((stage) => stage.id === "port-adapter-bindings" && portRealizationStage
      ? { ...stage, executors: [...stage.executors, ...portRealizationStage.executors] } : stage)
      .filter((stage) => stage.executors.some((executor) =>
        executor.ruleId && executorProducer(executor.ruleId, executor, "react-client") === "clients"));

    if (nativeSelected || typeLocalitySelected) {
      for (const registeredStage of stages) {
        const stage = { ...registeredStage, executors: registeredStage.executors.filter((executor) =>
          executor.ruleId && executorProducer(executor.ruleId, executor, "react-client") === "clients") };
        if (!nativeSelected && !["type-locality", "port-adapter-bindings"].includes(stage.id)) continue;
        if (["type-locality", "port-adapter-bindings"].includes(stage.id) && !typeLocalitySelected) continue;
        if (["reference-structure", "style-policy", "library-dependencies"].includes(stage.id) && !scopedConfig.architecture) {
          for (const executor of stage.executors) execution.push(record({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "not-applicable", description: "This client has no architecture profile to evaluate." }));
          continue;
        }
        write(`\n=== ${stage.id} (${application.id}) ===`);
        const active = stage.executors.map((executor) => ({ ...executor, control: executor.ruleId ? getRuleControl(scopedConfig.rules, executor.ruleId) : null }));
        for (const item of active.filter(({ control, rule }) => control && !control.enabled && rule !== "port-realization")) {
          const executor = cleanExecutor(item);
          execution.push(record({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: "disabled",
            description: `Rule ${item.ruleId} is disabled for application ${application.id}.` }));
        }
        const executors = active.filter(({ control, rule }) => !control || control.enabled || rule === "port-realization").map(cleanExecutor);
        if (!executors.length) continue;
        if (stage.id === "type-locality") {
          if (!typeSourceFiles.length) {
            for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
              application: { ...application, owner }, status: "not-applicable",
              description: "The application has no owned TypeScript source files." }));
            continue;
          }
          if (!appProjects.length || !eligibleTypeFiles.length) {
            const message = !appProjects.length
              ? `Application ${application.id} has TypeScript source files but no explicitly owned TypeScript project.`
              : `Application ${application.id} has TypeScript source files that are not included in an explicitly owned TypeScript project.`;
            errors.push({ stage: stage.id, message, owner });
            for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
              application: { ...application, owner }, status: "failed",
              description: `Execution of ${stage.id} could not establish project coverage for application ${application.id}.`, error: message }));
            continue;
          }
        }
        const evidence: Evidence = {};
        try {
          const ownerPortReferences = stage.id === "port-adapter-bindings" || stage.id === "type-locality"
            ? (portReferences ??= ruleApplicationReferences(config)).filter((reference) => reference.applicationId === application.id) : [];
          const ownerPortRealizationApplications = (realizationApplications ?? []).filter(({ repositoryOwner }) =>
            repositoryOwner.workspaceId === application.workspaceId &&
            (repositoryOwner.kind !== "business-unit" || repositoryOwner.applicationId === application.id));
          if (stage.id === "port-adapter-bindings" && inventory.nodes && !workspaceResolver) {
            workspaceResolver = createWorkspaceResolver(resolverOptions({ root: repositoryRoot, config,
              inventory: { ...inventory, nodes: inventory.nodes, issues: inventory.issues ?? [], excluded: inventory.excluded ?? [] }, projects, resolverContext }));
          }
          const found = providerForStage(stage.id, { root: ownerRoot, repositoryRoot, config: scopedConfig, resolverContext: resolverContext as ReturnType<typeof createResolverContext>,
            projects: appProjects, localReferences, eligibleFiles: eligibleTypeFiles, requiredFiles: typeSourceFiles,
            ...(stage.id === "port-adapter-bindings" ? {
              executors,
              portRealizationApplications: ownerPortRealizationApplications,
              portRealizationExecution: execution,
              portRealizationFullCheck: command === "check" && analysisScope?.full === true && !workspaceCommandFlags(eslintArgs).checksOnly,
              files: clientFiles.filter((file) => !isIgnoredPath(relative(ownerRoot, file), scopedConfig.ignores) &&
                !classifyTestFile(file, scopedConfig, ownerRoot)),
            } : {}),
            portReferences: ownerPortReferences, resolveTypeSpecifier: workspaceResolver?.resolve }, evidence);
          diagnostics.push(...found.map((diagnostic: Diagnostic) => rebaseDiagnostic(diagnostic, ownerRoot, clientConfig.ownerRootRelative)));
          for (const executor of executors.filter(({ rule }) => rule !== "port-realization")) {
            const scope = stageScope(stage.id, executor, evidence);
            execution.push(record({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: scope.status ?? "completed",
              paths: scope.paths.map((file) => stage.id === "port-adapter-bindings" || clientConfig.ownerRootRelative === "."
                ? file : `${clientConfig.ownerRootRelative}/${file}`), coverage: scope.coverage,
              description: `Executed ${stage.id} for application ${application.id}.` }));
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          errors.push({ stage: stage.id, message, owner });
          for (const executor of executors) execution.push(record({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "failed", description: `Execution of ${stage.id} failed for application ${application.id}.`, error: message }));
        }
      }
    }

    if (eslintSelected) {
      const eslintExecutor = analysisStages.find((stage) => stage.id === "lint")!.executors
        .find(({ provider, integration, rule }) => provider === "eslint" && integration === "command" && rule === "eslint")!;
      const rejected = unsupportedEslintArgs(eslintArgs);
      const projectForFile = lintProjectIndex(repositoryRoot, appProjects, clientConfig);
      const manifest = clientConfig.typescript.manifest;
      const eligibleFiles = [];
      const unverifiedTypescript = [];
      for (const file of clientFiles) {
        if (!TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase())) {
          eligibleFiles.push(file);
          continue;
        }
        if (!matchesManifest(repositoryRoot, file, manifest)) {
          unverifiedTypescript.push({ file, reason: "outside the declared typescript.manifest" });
          continue;
        }
        if (projectForFile.get(file) === null) {
          unverifiedTypescript.push({ file, reason: "in multiple explicit application-owned TypeScript projects" });
          continue;
        }
        if (!projectForFile.has(file)) {
          unverifiedTypescript.push({ file, reason: "outside every explicit application-owned TypeScript project" });
          continue;
        }
        eligibleFiles.push(file);
      }
      if (rejected.length) {
        const message = `Client ESLint does not support forwarded arguments: ${rejected.join(" ")}.`;
        errors.push({ stage: "eslint", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
          description: "ESLint arguments could not be applied by the project-specific API runner.", error: message }));
      } else if (clientConfig.tools.eslint.enabled === false) {
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "disabled",
          description: `ESLint is disabled for application ${application.id}.` }));
      } else if (providerCompatibilityIssue(toolchain, "eslint")) {
        const message = providerCompatibilityIssue(toolchain, "eslint")!;
        errors.push({ stage: "eslint", code: "unsupported-provider", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "failed",
          description: "ESLint could not run because the selected provider is unsupported.", error: message }));
      } else if (clientFiles.length === 0) {
        const message = `Inventory has no owned source files for application ${application.id}; ESLint scope is unknown.`;
        errors.push({ stage: "eslint", message, owner });
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status: "unknown",
          description: message }));
      } else {
        write(`\n=== eslint (${application.id}) ===`);
        const scopeMessages = [];
        for (const { file, reason } of unverifiedTypescript) {
          const relativeFile = relative(repositoryRoot, file);
          const message = `TypeScript file ${relativeFile} is ${reason}; it was not parsed by ESLint.`;
          scopeMessages.push(message);
          errors.push({ stage: "eslint", message, owner });
          execution.push(record({ executor: { provider: "typescript", integration: "project", rule: "typescript-project-membership" },
            application: { ...application, owner }, status: "unknown", paths: [relativeFile], description: message, error: message }));
        }
        const groups = new Map<WorkspaceProject | null, string[]>();
        const untypedFiles = eligibleFiles.filter((file) => !TYPESCRIPT_EXTENSIONS.has(path.extname(file).toLowerCase()));
        if (untypedFiles.length) groups.set(null, untypedFiles);
        for (const file of eligibleFiles.filter((entry) => TYPESCRIPT_EXTENSIONS.has(path.extname(entry).toLowerCase()))) {
          const project = projectForFile.get(file)!;
          if (!groups.has(project)) groups.set(project, []);
          groups.get(project)!.push(file);
        }
        const syntaxOnly = eslintArgs.includes("--eslint-only") ? [] : unverifiedTypescript
          .map(({ file }) => file).filter(file => sourceLint?.byFile[relative(repositoryRoot, file)]);
        const allErrors = [];
        const observedFiles = [];
        const expectedFiles = [...eligibleFiles];
        for (const [project, files] of groups) {
          const key = JSON.stringify([application.id, project?.path]);
          const lint = await lintChangedFiles(repositoryRoot, files, key, previousLint, (selected) => lintSession!.lint({ sourceLint, applicationId: application.id,
            fix: eslintArgs.includes("--fix"),
            eslintOnly: eslintArgs.includes("--eslint-only"),
            extensionPath, typescriptProject: project ? relative(repositoryRoot, path.resolve(repositoryRoot, project.path)) : null,
            files: selected, timeoutMs: timeout }));
          if (collectLintGroups) lintGroups.set(key, lint);
          diagnostics.push(...lint.diagnostics);
          allErrors.push(...lint.errors);
          const failedRules = lint.execution.filter(({ status }) => status === "failed");
          if (failedRules.length) allErrors.push(`${failedRules.length} ESLint rule execution(s) failed for application ${application.id}.`);
          observedFiles.push(...lint.paths);
          for (const entry of lint.execution) {
            execution.push({ ...entry, owner: structuredClone(owner), scope: { ...entry.scope, paths: entry.scope?.paths ?? [] } });
          }
        }
        if (syntaxOnly.length) {
          const lint = await lintSession!.lint({ applicationId: application.id, files: syntaxOnly, sourceLint,
            syntaxOnly: true, typescriptProject: null, timeoutMs: timeout });
          diagnostics.push(...lint.diagnostics);
          allErrors.push(...lint.errors);
          execution.push(...lint.execution.map(entry => ({ ...entry, owner: structuredClone(owner) })));
        }
        const observedSet = new Set(observedFiles);
        const missingResults = expectedFiles.filter((file) => !observedSet.has(file));
        if (missingResults.length) allErrors.push(`ESLint returned no file results for: ${missingResults.map((file) => relative(repositoryRoot, file)).join(", ")}.`);
        if (allErrors.length) errors.push({ stage: eslintArgs.includes("--fix") ? "eslint-fix" : "eslint", message: allErrors.join("\n"), owner });
        const unknownRules: boolean = execution.some((entry) => entry.owner && "applicationId" in entry.owner && entry.owner.applicationId === application.id &&
          entry.executor?.provider === "eslint" && (entry.status === "unknown" || entry.scope?.coverage === "unknown"));
        const status: ExecutionRecord["status"] = allErrors.length ? "failed" : scopeMessages.length || unknownRules ? "unknown" : "completed";
        const files = [...new Set(observedFiles)].map((file) => relative(repositoryRoot, file));
        execution.push(record({ executor: eslintExecutor, application: { ...application, owner }, status,
          paths: files, coverage: status === "completed" ? "observed" : "unknown",
          description: `ESLint returned results for ${files.length} inventory-owned files for application ${application.id}.`,
          ...((allErrors.length || scopeMessages.length) ? { error: [...allErrors, ...scopeMessages].join("\n") } : {}) }));
      }
    }

    if (eslintSelected) attachUiPolicyExecution({ application: { ...application, owner }, policies: uiPolicyApplications,
      files: clientFiles.filter((file) => !isIgnoredPath(relative(ownerRoot, file), scopedConfig.ignores) &&
        !classifyTestFile(file, scopedConfig, ownerRoot)), execution, repositoryRoot });

    // The resolved TS project graph supplies exact typed-file membership without invoking tsc.
  }
  } finally { await lintSession?.close(); }
  return { diagnostics, errors, execution, ...(collectLintGroups && { lintGroups }) };
}
