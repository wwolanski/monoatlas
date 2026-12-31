import { isRepositoryNativeCheckSelected, workspaceCommandFlags } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, ProviderOutput, WorkspaceRecord } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { observeBackendRealizationSources } from "#src/features/analysis/infrastructure/checks/backend-realization.js";
import { missingRealizationDirectories, observePortableUiSources } from "#src/features/analysis/infrastructure/checks/extension-sources.js";
import { createStateRealizationProject, observeStateRealization } from "#src/features/analysis/infrastructure/checks/state-realization.js";
import { collectWorkflowRealization } from "#src/features/analysis/infrastructure/checks/workflow-realization.js";
import { evaluateExtensionEvidence } from "#src/features/architecture/index.js";
import { extensionRuleApplications, projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { createDiagnostic } from "#src/features/diagnostics/index.js";
import { getRuleControl, isRuleExcepted } from "#src/features/rules/controls.js";
import { architectureMessages } from "#src/features/rules/index.js";

type Application = ReturnType<typeof extensionRuleApplications>[number];
type ExtensionEvidence = Parameters<typeof evaluateExtensionEvidence>[0];
type GraphEdge = ProviderContext["graph"]["edges"][number];
type Observation = { facts: ExtensionEvidence } | { error: string };

const definitions = new Map(Object.values(architectureMessages)
  .filter(({ executors }) => executors.some(({ rule }) => rule === "extension-realization"))
  .map((definition) => [definition.code, definition]));
const sourceFile = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const declarationFile = /\.d\.[cm]?ts$/i;
const inside = (parent: string, child: string) => parent === "." || child === parent || child.startsWith(parent + "/");
const severityRank = { info: 0, warning: 1, error: 2 };

function observe(context: ProviderContext, application: Application, productionFiles: readonly string[], definitionsInScope: readonly string[],
  edgesByPath: ReadonlyMap<string, readonly GraphEdge[]>, stateProject: (workspaceId: string) => ReturnType<typeof createStateRealizationProject>): ExtensionEvidence {
  const { root, inventory } = context;
  const { extension, mechanism, definitionPaths, expectedPath, backendPaths, repositoryOwner: { workspaceId } } = application;
  const complete = inventory.selection?.status !== "unavailable" && inventory.nodes.some(({ id, managed }) => id === workspaceId && managed) &&
    !inventory.issues.some(({ field, workspaceId: owner }) =>
      field ? [...definitionPaths, ...application.sourceRoots].some((base) => inside(base, field)) : owner === workspaceId);
  const importEdges = productionFiles.flatMap((file) => edgesByPath.get(file) ?? []).flatMap(({ path, specifier, sourceTarget, target }) =>
    path && specifier ? [{ path, specifier, target: sourceTarget ?? target ?? null }] : []);
  const inputs = { root, definitionFiles: definitionsInScope, productionFiles };
  if (extension === "ui" || extension === "react") {
    return { ...observePortableUiSources(root, expectedPath, definitionsInScope), complete };
  }
  if (extension === "workflow-state" && (mechanism === "xstate" || mechanism === "custom")) {
    const resolvedImports = importEdges.flatMap(({ path, specifier, target }) => target ? [{ source: path, specifier, target }] : []);
    const results = collectWorkflowRealization({ ...inputs, engine: mechanism, resolvedImports });
    return { ...results, complete };
  }
  if (extension === "backend-integration" || extension === "server-cache") {
    const result = observeBackendRealizationSources(root, {
      extension, mechanism: mechanism ?? undefined, productionFiles, definitionPaths: definitionsInScope,
      ...(application.transportPath ? { transportPath: application.transportPath } : {}),
      backendFiles: productionFiles.filter((file) => backendPaths.some((base) => inside(base, file)) &&
        !definitionPaths.some((base) => inside(base, file))),
      importEdges: importEdges.map(({ path, ...edge }) => ({ ...edge, from: path })),
    });
    return { ...result, complete };
  }
  if (mechanism === "zustand" || mechanism === "react" || mechanism === "custom") {
    return { ...observeStateRealization({ ...inputs, engine: mechanism, importEdges, project: stateProject(workspaceId) }), complete };
  }
  return { complete: false, definitions: [], unresolvedDefinitions: [`No source recognizer for ${extension} with mechanism ${mechanism}.`], unresolvedUses: [] };
}

function selection(application: Application, context: ProviderContext, commandSelected: boolean) {
  const { ruleId, controls, repositoryOwner, applicability, expectedPath } = application;
  if (!commandSelected) return "command-excluded";
  if (!context.analysisScope.selectedWorkspaceIds.includes(repositoryOwner.workspaceId)) return "not-selected";
  if (!controls.enabled) return "disabled";
  if (applicability !== "applicable") return "not-applicable";
  if (isRuleExcepted({ [ruleId]: controls }, ruleId, expectedPath)) return "excepted";
  return "completed";
}

function record(application: Application, status: Parameters<typeof createExecutionRecord>[0]["status"], description: string,
  paths: readonly string[] = [], coverage: "observed" | "unknown" = "unknown", evidence?: unknown,
  error?: Parameters<typeof createExecutionRecord>[0]["error"]): WorkspaceRecord {
  const { ruleId, id, repositoryOwner: owner } = application;
  const { provider, integration, rule } = definitions.get(ruleId)!.executors[0];
  return { owner, ...createExecutionRecord({ executor: { provider, integration, rule }, ruleId, ruleApplicationId: id, status,
    scope: { kind: "paths", paths, coverage, description }, error }), ...(evidence ? { evidence } : {}) };
}

function checkApplication(application: Application, context: ProviderContext, output: ProviderOutput, paths: readonly string[],
  facts: ExtensionEvidence, fullCheck: boolean, missingOwnedUi: boolean) {
  const { id, ruleId, controls, repositoryOwner: owner, expectedPath, phase, extension } = application;
  const { workspaceId } = owner;
  const definition = definitions.get(ruleId)!;
  const { provider, rule } = definition.executors[0];
  const result = evaluateExtensionEvidence(extension === "react" ? { ...facts,
    definitions: facts.definitions.filter(({ consumers }) => consumers.length) } : facts);
  const assessment = phase === "definition" || (extension === "react" && result.use.outcome === "not-applicable") ? result.definition : result.use;
  const evidence = { ruleApplicationId: id, owner, expectedPath, origins: application.origins, assessment };
  if (assessment.outcome === "not-applicable") {
    output.execution.push(record(application, "not-applicable", "No confirmed owned definition was available for assessment.", [], "unknown", evidence));
    return;
  }
  if (assessment.outcome === "unknown") {
    output.execution.push(record(application, "completed", assessment.reasons.join(" "), paths, "unknown", evidence));
    if (fullCheck && controls.severity === "error") output.unknown?.push({ workspaceId, rule: ruleId, repositoryOwner: owner,
      path: expectedPath, reason: assessment.reasons.join(" "), evidence });
    return;
  }
  if (assessment.outcome === "satisfied") {
    const site = "consumer" in assessment ? assessment.consumer : assessment.definitions[0].site;
    output.execution.push(record(application, "completed", `Observed ${site.symbol} in ${site.path}.`, paths, "observed", evidence));
    return;
  }
  if (missingOwnedUi) {
    output.execution.push(record(application, "completed", "No UI implementation in the declared role. See STRUCTURE-015 for this boundary.",
      paths, "observed", evidence));
    return;
  }
  const site = phase === "use" && result.use.outcome === "missing" ? result.use.definitions
    .find(({ path }) => !isRuleExcepted({ [ruleId]: controls }, ruleId, path)) : { path: expectedPath };
  if (!site) {
    output.execution.push(record(application, "excepted", "The owned definitions are covered by path exceptions.", [], "unknown", evidence));
    return;
  }
  const missingPaths = phase === "definition" ? missingRealizationDirectories(context.root, application.requiredPaths) : [];
  const ownerRules = owner.kind !== "package" ? context.config.model.applications.find(({ id }) => id === owner.applicationId)?.rules : undefined;
  const structureControls = { ...context.config.tooling.rules, ...ownerRules };
  const structure = getRuleControl(structureControls, "STRUCTURE-004");
  const structureCoversAbsence = context.command !== "lint" && structure.enabled &&
    severityRank[structure.severity ?? "error"] >= severityRank[controls.severity] &&
    missingPaths.some((file) => !isRuleExcepted(structureControls, "STRUCTURE-004", file));
  if (!structureCoversAbsence) {
    const { path: file, ...location } = site;
    output.diagnostics.push(createDiagnostic({
      ruleId, capability: definition.capability ?? "architecture.extension-realization", provider: { id: provider, rule },
      severity: controls.severity, certainty: "static-approximation",
      message: `${definition.summary} ${definition.fix}`, location: { file, ...location }, evidence,
    }));
  }
  const description = missingPaths.length && structureCoversAbsence
    ? `Required role ${missingPaths[0]} is absent. See STRUCTURE-004 for this boundary.`
    : `No production ${application.extension} ${phase === "definition" ? "implementation" : "consumer"} in ${expectedPath}.`;
  output.execution.push(record(application, "completed", description, paths, "observed", evidence));
}

/** Observe implementation obligations on the same production inventory used by the owner checks. */
export function checkWorkspaceExtensionRealization(context: ProviderContext): ProviderOutput {
  const { config, command, eslintArgs, inventory, analysisScope } = context;
  const output: ProviderOutput = { diagnostics: [], errors: [], execution: [], unknown: [] };
  const { model, configurationAuthored, configurationMounts } = config;
  const choices = projectOwnerArchitectureChoices({ ...model, config: configurationAuthored ?? config,
    mounts: configurationMounts, authored: Boolean(config.ownerConfigurationVersion) });
  const applications = extensionRuleApplications(model, choices).filter(({ extension }) => extension !== "ports-and-adapters");
  const commandSelected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const fullCheck = command === "check" && analysisScope.full && !workspaceCommandFlags(eslintArgs).checksOnly;
  const owned = Map.groupBy(inventory.files.filter(({ path, testOnly, toolingConfig }) =>
    !testOnly && !toolingConfig && sourceFile.test(path) && !declarationFile.test(path)), ({ workspaceId }) => workspaceId);
  const edgesByPath = Map.groupBy(context.graph.edges, ({ path }) => path ?? "");
  const stateApplications = Map.groupBy(applications.filter((application) =>
    ["client-state", "ui-state", "global-state"].includes(application.extension) &&
    selection(application, context, commandSelected) === "completed"), ({ repositoryOwner }) => repositoryOwner.workspaceId);
  const stateProjects = new Map<string, ReturnType<typeof createStateRealizationProject>>();
  const stateProject = (workspaceId: string) => {
    let project = stateProjects.get(workspaceId);
    if (!project) {
      const workspaceFiles = (owned.get(workspaceId) ?? []).map(({ path }) => path).sort();
      const roots = (stateApplications.get(workspaceId) ?? []).flatMap(({ definitionPaths, sourceRoots }) => [...definitionPaths, ...sourceRoots]);
      const files = workspaceFiles.filter((file) => roots.some((root) => inside(root, file)));
      const importEdges = workspaceFiles.flatMap((file) => edgesByPath.get(file) ?? []).flatMap(({ path, specifier, sourceTarget, target }) =>
        path && specifier ? [{ path, specifier, target: sourceTarget ?? target ?? null }] : []);
      project = createStateRealizationProject({ root: context.root, files, importEdges });
      stateProjects.set(workspaceId, project);
    }
    return project;
  };
  const evidenceByScope = new Map<string, Observation>();
  const scopeIdentity = ({ repositoryOwner, extension, definitionPaths }: Application) =>
    JSON.stringify([repositoryOwner, extension === "react" || extension === "ui" ? ["portable-ui", definitionPaths] : extension]);
  const selectedUiScopes = new Map(applications.filter((application) => application.extension === "ui" &&
    selection(application, context, commandSelected) === "completed").map((application) => [scopeIdentity(application), application.controls.severity]));
  for (const application of applications) {
    const { extension, repositoryOwner, applicability, expectedPath, sourceRoots, definitionPaths, phase, target } = application;
    const status = selection(application, context, commandSelected);
    if (status !== "completed") {
      output.execution.push(record(application, status, `Declared ${extension} scope ${expectedPath} (${applicability}).`));
      continue;
    }
    const files = (owned.get(repositoryOwner.workspaceId) ?? []).map(({ path }) => path).sort();
    const productionFiles = files.filter((file) => sourceRoots.some((owner) => inside(owner, file)));
    const definitionFiles = files.filter((file) => definitionPaths.some((owner) => inside(owner, file)));
    const identity = scopeIdentity(application);
    const paths = [...target.paths, ...(phase === "definition" ? definitionFiles : productionFiles)];
    let observation = evidenceByScope.get(identity);
    if (!observation) {
      try {
        observation = { facts: observe(context, application, productionFiles, definitionFiles, edgesByPath, stateProject) };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        observation = { error: message };
        output.errors.push({ stage: "extension-realization", code: "provider-error", message, owner: repositoryOwner,
          workspaceId: repositoryOwner.workspaceId, field: expectedPath });
      }
      evidenceByScope.set(identity, observation);
    }
    if ("error" in observation) {
      output.execution.push(record(application, "failed", `Unable to observe ${extension} in ${expectedPath}.`, paths,
        "unknown", undefined, { kind: "provider", message: observation.error }));
      continue;
    }
    const uiSeverity = selectedUiScopes.get(identity);
    const missingOwnedUi = extension === "react" && uiSeverity !== undefined &&
      severityRank[uiSeverity] >= severityRank[application.controls.severity] &&
      evaluateExtensionEvidence(observation.facts).definition.outcome === "missing";
    checkApplication(application, context, output, paths, observation.facts, fullCheck, missingOwnedUi);
  }
  return output;
}
