import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type {
  WorkspaceContext, WorkspaceGraph, WorkspaceInventory, WorkspaceOperations, WorkspaceScope,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { workspaceEslintArgumentError, workspaceLintFiles } from "#src/features/analysis/application/workspace-arguments.js";
import type { Measure, ObservationData, WorkspaceObservation, WorkspaceReadObservation } from "#src/features/analysis/application/workspace-observation.types.js";
import { resolveWorkspaceAnalysisScope } from "#src/features/analysis/domain/analysis-scope.js";
import { repositorySystemInputPaths, resolveRepositoryOwner } from "#src/features/architecture/index.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";
import { CODEGRAPH_GITIGNORE_PATH } from "#src/features/architecture/primitives.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/validation.js";

function requiredCodeGraphStage() {
  const stage = analysisStages.find((entry) => entry.id === "codegraph-source-index");
  if (!stage) throw new TypeError("Missing analysis stage: codegraph-source-index");
  return stage;
}

const codeGraphStage = requiredCodeGraphStage();

type WorkspaceObservationResult =
  | { kind: "stopped"; data: ObservationData }
  | { kind: "observed"; observation: WorkspaceObservation };

export function errorMessage(error: unknown): string {
  return typeof error === "object" && error !== null && "message" in error && typeof error.message === "string"
    ? error.message : String(error);
}

function stopped(data: ObservationData): WorkspaceObservationResult {
  return { kind: "stopped", data };
}

function selectedForCodeGraph(command: WorkspaceContext["command"], selected: boolean): boolean {
  return selected && codeGraphStage.commands.includes(command);
}

export function observeWorkspace(
  operations: Pick<WorkspaceOperations,
    "fingerprint" | "discover" | "resolveLintFile" | "discoverProjects" | "observe" | "validateExtensionRegistry" | "describeToolchain" | "affectedPolicyContext">,
  context: WorkspaceContext,
  measure: Measure,
): WorkspaceObservationResult {
  const { root, config, command, eslintArgs = [] } = context;
  const data: ObservationData = {
    configuration: { status: "resolved", fingerprint: config.model.fingerprint },
    errors: [],
    records: [],
  };
  const argumentError = workspaceEslintArgumentError(command, eslintArgs);
  if (argumentError) {
    data.errors.push({ stage: "eslint", code: "unsupported-arguments", message: argumentError });
    data.records.push({ executor: { provider: "eslint", integration: "command", rule: "eslint" },
      owner: { kind: "repository" }, status: "failed",
      scope: { kind: "repository", paths: [], coverage: "unknown", description: argumentError }, error: { message: argumentError } });
    return stopped(data);
  }

  let before: string;
  let workspace: WorkspaceInventory;
  try {
    const registry = mergeRuleRegistries(lintMessageRegistry, context.extension?.registry ?? context.extensionRegistry ?? {});
    operations.validateExtensionRegistry?.(registry);
    validateRuleConfiguration(registry, config.tooling.rules);
    for (const app of config.model.applications) validateRuleConfiguration(registry, app.rules);
    before = measure("fingerprint-before", () => operations.fingerprint(root));
    workspace = measure("discovery", () => operations.discover(context));
    data.workspace = workspace;
  } catch (error) {
    data.configuration = { status: "invalid", fingerprint: null };
    data.errors.push({ stage: "workspace-discovery", code: "input-error", message: errorMessage(error) });
    return stopped(data);
  }

  const deferredSymlinkIssues = workspace.issues.filter((issue) => issue.code === "source-symlink");
  data.errors.push(...workspace.issues.filter((issue) => issue.code !== "source-symlink")
    .map((issue) => ({ stage: "workspace-discovery", ...issue })));
  if (data.errors.length) return stopped(data);

  let discovered: WorkspaceObservation["discovered"];
  try {
    discovered = measure("projects", () => operations.discoverProjects({ ...context, inventory: workspace }));
  } catch (error) {
    data.errors.push({ stage: "workspace-projects", code: "provider-error", message: errorMessage(error) });
    return stopped(data);
  }
  data.errors.push(...discovered.errors);

  if (operations.describeToolchain) {
    try {
      data.toolchain = measure("toolchain", () => operations.describeToolchain!.call(operations,
        { ...context, inventory: workspace, projects: discovered.projects }));
      data.errors.push(...(data.toolchain.errors ?? []).map((error) => ({ stage: "toolchain", ...error })));
    } catch (error) {
      data.errors.push({ stage: "toolchain", code: "identity-error", message: errorMessage(error) });
    }
  }

  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const codeGraphSelected = selectedForCodeGraph(command, selected);
  let graph: WorkspaceGraph;
  try {
    graph = selected || context.scope?.mode === "affected"
      ? measure("observe", () => operations.observe({ ...context, inventory: workspace,
        projects: discovered.projects, projectErrors: discovered.errors }))
      : { apiVersion: "monoatlas.workspace-graph/v1", nodes: workspace.nodes, edges: [], manifests: [], projects: [],
        errors: [], unknown: [], prerequisites: [], status: "not-run" };
  } catch (error) {
    data.errors.push({ stage: "workspace-imports", code: "provider-error", message: errorMessage(error) });
    return stopped(data);
  }
  data.graph = graph;

  let scope: WorkspaceScope;
  try {
    const policyContext = context.scope?.mode === "affected" ? operations.affectedPolicyContext?.(context) : undefined;
    scope = resolveWorkspaceAnalysisScope({ request: context.scope, inventory: workspace, graph, model: config.model, ...policyContext });
    data.scope = scope;
  } catch (error) {
    data.errors.push({ stage: "analysis-scope", code: "invalid-scope", message: errorMessage(error) });
    return stopped(data);
  }

  const requestedFiles = workspaceLintFiles(eslintArgs);
  const lintFiles = new Set<string>();
  if (requestedFiles.length) {
    try {
      if (context.scope?.mode !== "selected" || context.scope.owners.length !== 1) {
        throw new Error("--file requires exactly one --owner.");
      }
      const selector = context.scope.owners[0];
      const target = workspace.nodes.find((node) => node.id === selector ||
        node.owner?.kind === "application" && selector === `application:${node.owner.applicationId}` ||
        node.owner?.kind === "package" && selector === `package:${node.owner.packageId}`);
      if (!target) throw new Error(`Unknown selected owner: ${selector}`);
      const owned = new Set(workspace.files.filter((file) => file.workspaceId === (target.owner?.workspaceId ?? target.id))
        .map((file) => file.path));
      for (const requested of requestedFiles) {
        const relative = operations.resolveLintFile?.(root, requested, config.tooling.ignores);
        if (!relative || !owned.has(relative)) {
          throw new Error(`--file is not an eligible source file in the selected owner: ${requested}`);
        }
        lintFiles.add(relative);
      }
    } catch (error) {
      data.errors.push({ stage: "analysis-scope", code: "invalid-file-selection", message: errorMessage(error) });
      return stopped(data);
    }
  }

  const executionToolchain = data.toolchain && {
    ...data.toolchain,
    providers: data.toolchain.providers.map(({ runtimeDependencies, ...provider }) => {
      void runtimeDependencies;
      return provider;
    }),
  };
  const observation: WorkspaceObservation = {
    ...data,
    workspace,
    graph,
    scope,
    before,
    discovered,
    selected,
    codeGraphSelected,
    deferredSymlinkIssues,
    ...(lintFiles.size ? { lintFiles } : {}),
    ...(executionToolchain ? { executionToolchain } : {}),
    testingErrorIndex: data.errors.length,
  };
  return { kind: "observed", observation };
}

export function observeReadInputs(
  operations: Pick<WorkspaceOperations, "observeSemanticPortTypes" | "fingerprint" | "readCodeGraphGitignore">,
  context: WorkspaceContext,
  observation: WorkspaceObservation,
  measure: Measure,
): WorkspaceReadObservation {
  const { root, command, config } = context;
  const errors = [...observation.errors];
  const semanticObservation = command !== "typecheck" && operations.observeSemanticPortTypes
    ? measure("semantic-port-types", () => operations.observeSemanticPortTypes!(root, observation.discovered.projects))
    : undefined;
  const graph = observation.graph;
  const workspace = observation.workspace;
  const observedPaths = [
    ...(semanticObservation?.paths ?? []),
    ...(graph.edges ?? []).flatMap((edge) => [edge.target, edge.sourceTarget, edge.installedManifest]
      .filter((filename): filename is string => Boolean(filename && !filename.startsWith("node:") && !edge.status.includes("builtin")))),
    ...(graph.packageContractFacts?.observedPaths ?? []),
    ...(observation.discovered.observedPaths ?? []),
    ...observation.discovered.projects.flatMap((project) => [project.path, ...project.fileNames]),
    ...(observation.selected ? workspace.files.filter((file) => file.owner?.kind === "application" || file.owner?.kind === "business-unit")
      .filter((file) => config.model.applications.some((app) => app.profile?.id === "node-server" && app.id === file.owner?.applicationId))
      .map((file) => file.path) : []),
    ...(observation.selected ? systemObservedPaths(config.model, workspace) : []),
    ...(observation.codeGraphSelected && operations.readCodeGraphGitignore ? [CODEGRAPH_GITIGNORE_PATH] : []),
  ];
  let observedBefore: string | undefined;
  try {
    observedBefore = operations.fingerprint(root, observedPaths);
  } catch (error) {
    errors.push({ stage: "workspace-inputs", code: "input-error", message: errorMessage(error) });
  }
  return { ...observation, errors, semanticObservation, observedPaths,
    ...(observedBefore !== undefined ? { observedBefore } : {}) };
}

function systemObservedPaths(model: RepositoryModel, inventory: WorkspaceInventory): string[] {
  if (!model.system) return [];
  const owners = new Set<string>();
  for (const app of model.applications.filter(({ profile }) => profile?.id === "react-client")) owners.add(`application:${app.id}`);
  for (const operation of Object.values(model.system.operations)) {
    const app = model.applications.find(({ id }) => id === operation.owner);
    if (app) owners.add(`application:${app.id}`);
  }
  for (const consumer of Object.values(model.system.consumers)) {
    if (consumer.ownerKind === "package") owners.add(`package:${consumer.owner}`);
    else {
      const app = model.applications.find(({ id }) => id === consumer.owner);
      if (app) owners.add(`application:${app.id}`);
    }
  }
  for (const contract of Object.values(model.system.contracts)) {
    const pkg = model.packages.find(({ id }) => id === contract.owner);
    if (pkg) owners.add(`package:${pkg.id}`);
  }
  for (const artifact of Object.values(model.system.artifacts)) owners.add(`${artifact.owner.kind}:${artifact.owner.id}`);
  const paths = new Set<string>();
  for (const input of repositorySystemInputPaths(model.system)) paths.add(input);
  for (const file of inventory.files) {
    const resolved = resolveRepositoryOwner(model, file.path);
    const key = resolved.applicationId ? `application:${resolved.applicationId}` : resolved.packageId ? `package:${resolved.packageId}` : null;
    if (key && owners.has(key)) paths.add(file.path);
  }
  return [...paths].sort();
}
