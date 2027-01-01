import path from "node:path";

import {
  isOwnerNativeCheckSelected,
  isRepositoryNativeCheckSelected,
  selectWorkspaceTools,
} from "#src/features/analysis/application/command-selection.js";
import type { WorkspaceConfig, WorkspaceInventory, WorkspaceProject, WorkspaceRecord, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { LintGroups } from "#src/features/analysis/composition/incremental-lint.types.js";
import { sourceLintInputs } from "#src/features/analysis/composition/source-lint-inputs.js";
import { recordClientExecution } from "#src/features/analysis/composition/workspace-client-execution.js";
import { runClientLint } from "#src/features/analysis/composition/workspace-client-lint.js";
import { runClientNativeStages } from "#src/features/analysis/composition/workspace-client-native.js";
import type { ClientAnalysis, ClientInput, ClientNativeState, ProjectedClientConfig, ScopedConfig } from "#src/features/analysis/composition/workspace-client.types.js";
import { attachUiPolicyExecutionRecords } from "#src/features/analysis/domain/ui-policy-execution.js";
import { createWorkspaceClientLintSession } from "#src/features/analysis/infrastructure/eslint/workspace-client-lint.js";
import type { ArchitectureInput, ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices, resolveUiPolicies } from "#src/features/architecture/inspection.js";
import { deriveApplicationTestingRoots, isIgnoredPath } from "#src/features/configuration/index.js";
import { classifyTestFile } from "#src/features/repository/observations.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
import type { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";

type Application = ResolvedRepositoryApplication;
type Testing = ProjectedClientConfig["testing"];
type Tooling = Pick<ProjectedClientConfig, "alias" | "typescript" | "testing" | "tools" | "rules"> & {
  paths?: { packages?: string; tsconfig?: string };
  ignores?: string[];
  typeLocality?: { ignoredPrefixes?: string[] };
};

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
  const diagnostics: ClientAnalysis["diagnostics"] = [];
  const errors: ClientAnalysis["errors"] = [];
  const execution: ClientAnalysis["execution"] = [];
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const nativeState: ClientNativeState = {};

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
      execution.push(recordClientExecution({ executor: { provider: "monoatlas", integration: "native", rule: "client-analysis" },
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
    runClientNativeStages({ repositoryRoot, ownerRoot, application, owner, config, inventory, projects, clientConfig, scopedConfig,
      appProjects, clientFiles, typeSourceFiles, eligibleTypeFiles, nativeSelected, typeLocalitySelected, realizationApplications,
      command, eslintArgs, analysisScope, resolverContext: resolverContext as ReturnType<typeof createResolverContext>, localReferences, diagnostics, errors, execution, write, state: nativeState });

    if (eslintSelected) await runClientLint({ repositoryRoot, application, owner, clientConfig, appProjects, clientFiles, eslintArgs,
      toolchain, sourceLint, timeout, previousLint, lintSession: lintSession!, collectLintGroups, lintGroups, diagnostics, errors, execution, write, extensionPath });

    if (eslintSelected) attachUiPolicyExecution({ application: { ...application, owner }, policies: uiPolicyApplications,
      files: clientFiles.filter((file) => !isIgnoredPath(relative(ownerRoot, file), scopedConfig.ignores) &&
        !classifyTestFile(file, scopedConfig, ownerRoot)), execution, repositoryRoot });

    // The resolved TS project graph supplies exact typed-file membership without invoking tsc.
  }
  } finally { await lintSession?.close(); }
  return { diagnostics, errors, execution, ...(collectLintGroups && { lintGroups }) };
}
