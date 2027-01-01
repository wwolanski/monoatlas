import path from "node:path";

import { isRepositoryNativeCheckSelected } from "#src/features/analysis/application/command-selection.js";
import type { ProviderContext, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { mergePortGraphs } from "#src/features/analysis/composition/port-adapter-checks.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import type { Evaluation, Server, ServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.types.js";
import { evaluateServerBindings } from "#src/features/analysis/composition/workspace-server-bindings.js";
import { recordServerExecution } from "#src/features/analysis/composition/workspace-server-execution.js";
import { collectServerFastifyEvidence } from "#src/features/analysis/composition/workspace-server-fastify.js";
import { projectServerFindings, serverObservationStatus, serverSourceErrors } from "#src/features/analysis/composition/workspace-server-findings.js";
import { evaluateServerPortRealization, selectServerRealizationApplications } from "#src/features/analysis/composition/workspace-server-realization.js";
import { recordServerRuleExecutions } from "#src/features/analysis/composition/workspace-server-rules.js";
import { runServerTypeLocality } from "#src/features/analysis/composition/workspace-server-type-locality.js";
import { relevantGraphUnknown, scopedServerGraph, serverOpenapiUnknown, serverSourceUnknown } from "#src/features/analysis/composition/workspace-server-unknown.js";
import { collectServerEffectFacts } from "#src/features/analysis/infrastructure/eslint/server-effect-facts.js";
import {
  evaluateFastifyArchitecture, evaluatePortAdapterOperationContracts,
  evaluateServerArchitecture, evaluateServerRuntime, evaluateServerStorage,
  resolveTestingSystem, serverPortBoundaryContexts,
} from "#src/features/architecture/index.js";
import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { isRuleEnabled } from "#src/features/repository/index.js";
import { selectServerSourceFiles } from "#src/features/repository/observations.js";
import { collectServerPortAdapterFacts, collectServerRuntimeFacts, type SemanticPortTypes,
  collectServerStorageFacts,
} from "#src/features/repository/typescript.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { composeServerRuleApplications } from "#src/features/rules/applications.js";


function selectedApplications(applications: readonly ResolvedRepositoryApplication[], analysisScope?: WorkspaceScope) {
  if (!analysisScope || analysisScope.full) return applications;
  const selected = new Set(analysisScope.selectedWorkspaceIds ?? []);
  return applications.filter((app) => selected.has(app.workspaceId));
}

const inside = (parent: string | null | undefined, child: string | null | undefined) => child === parent || (parent === "."
  ? typeof child === "string" && child.length > 0 && !child.startsWith("/") && !child.split("/").some((part) => part === "." || part === "..")
  : typeof child === "string" && child.startsWith(`${parent}/`));

type ServerInput = Omit<ProviderContext, "projects" | "analysisScope" | "toolchain" | "command"> &
  Partial<Pick<ProviderContext, "projects" | "analysisScope" | "command">>;

function serverLimitations(selected: boolean, applications: Server[]): ServerAnalysis["limitations"] {
  return selected ? applications.map((app) => ({
    code: "server-static-evidence-boundary",
    owner: app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId },
    message: "Server architecture checks inspect static source facts; runtime behavior, dynamic loading, and TypeScript assignability are not proven.",
  })) : [];
}

/** Analyze server-owned sources and keep each finding attached to its declared owner/rule. */
export function runWorkspaceServerAnalysis({
  root, config, inventory, graph, projects = [], command = "check", eslintArgs = [], resolverContext, semanticPortTypes, analysisScope,
}: ServerInput): ServerAnalysis {
  if (typeof root !== "string" || !Array.isArray(inventory?.files)) {
    throw new TypeError("Server analysis requires a repository root and resolved inventory files.");
  }
  const repositoryRoot = path.resolve(root);
  const options = resolverOptions({ root: repositoryRoot, config, inventory, projects, resolverContext });
  const workspaceResolver = createWorkspaceResolver(options);
  const model = config?.model ?? config;
  const tooling = config?.tooling ?? model?.tooling ?? {};
  const testingDeclaration = config?.testingSystem ?? model?.testingSystem;
  const testingSystem = testingDeclaration ? resolveTestingSystem(model, testingDeclaration) : null;
  const applications = selectedApplications(model?.applications ?? [], analysisScope)
    .filter((app): app is Server => app.profile?.id === "node-server");
  const realizationApplications = selectServerRealizationApplications(model, config);
  const selected = isRepositoryNativeCheckSelected(command, eslintArgs);
  const diagnostics: ServerAnalysis["diagnostics"] = [];
  const errors: ServerAnalysis["errors"] = [];
  const execution: ServerAnalysis["execution"] = [];
  const unknown = [];
  const appResults: ServerAnalysis["server"]["applications"] = [];
  const portGraphs = [];

  for (const app of applications) {
    const owner = app.owner ?? { kind: "application", applicationId: app.id, workspaceId: app.workspaceId };
    const { ownerFiles, files, testPaths, testOwners, testFiles, productionFiles } = selectServerSourceFiles({
      root: repositoryRoot, app, inventory, tooling, testingSystem,
    });
    const applicationsForRules = composeServerRuleApplications({ ...model, tooling }, app);
    const eligibleFiles = new Set(files);
    const appUnknown = relevantGraphUnknown(graph, app, eligibleFiles).map((entry) => ({ ...entry, applicationId: app.id }));
    const portBindingResults = new Map<string, { paths: string[]; unknown: readonly { file?: string }[]; findings: readonly object[] }>();
    const requiredFiles = applicationsForRules.filter(({ filePresence }) => filePresence).flatMap(({ paths }) => paths);
    const ignoredRequiredFiles = requiredFiles.filter((file) => isIgnoredPath(file, tooling.ignores ?? []));

    runServerTypeLocality({ repositoryRoot, config, app, owner, ownerFiles, testFiles, projects, command, eslintArgs, diagnostics, errors, execution });

    if (!selected) {
      for (const application of applicationsForRules) {
        const paths = files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file)));
        execution.push(recordServerExecution({ ruleId: application.ruleId, ruleApplicationId: application.id, owner: application.repositoryOwner ?? owner,
          status: "not-selected", paths, description: `Server architecture was not selected for command "${command}".` }));
      }
      appResults.push({ id: app.id, owner, status: "not-run", findings: [], unknown: appUnknown });
      unknown.push(...appUnknown);
      continue;
    }

    const sourceUnknown = serverSourceUnknown(app, files);
    const boundaryContexts = serverPortBoundaryContexts(app);
    try {
      const effectFacts = collectServerEffectFacts({ root: repositoryRoot, files: productionFiles,
        settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } });
      const portsAndAdapters = boundaryContexts.length > 0 ? collectServerPortAdapterFacts({ root: repositoryRoot,
          settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext }, semanticPortTypes: semanticPortTypes as SemanticPortTypes | undefined, files, boundaryContexts,
          resolveTypeSpecifier: workspaceResolver.resolve, contractFiles: productionFiles }) : { ...mergePortGraphs([]), contracts: undefined };
      if (boundaryContexts.length) portGraphs.push(portsAndAdapters);
      const relevantGraph = scopedServerGraph(graph, eligibleFiles, appUnknown);
      const evaluation: Evaluation = evaluateServerArchitecture({ application: app, graph: relevantGraph as typeof relevantGraph & Parameters<typeof evaluateServerArchitecture>[0]["graph"],
        effects: effectFacts.effects, portsAndAdapters, testPaths, testOwners, files: productionFiles, ignored: ignoredRequiredFiles });
      const operations = evaluatePortAdapterOperationContracts(portsAndAdapters.contracts);
      evaluation.findings.push(...operations.findings);
      evaluation.unknown.push(...operations.unknown);
      evaluateServerBindings({ applicationsForRules, testFiles, tooling, app, repositoryRoot, portsAndAdapters, portBindingResults, evaluation });
      const portRealization = evaluateServerPortRealization({ app, applicationsForRules, realizationApplications, portsAndAdapters, command, analysisScope });
      diagnostics.push(...portRealization.diagnostics);
      execution.push(...portRealization.execution as typeof execution);
      unknown.push(...(portRealization.unknown ?? []));
      const { fastifyFacts, knipFacts } = collectServerFastifyEvidence({ app, repositoryRoot, productionFiles, graph, tooling, options });
      const runtimeFacts = collectServerRuntimeFacts({ root: repositoryRoot, files: productionFiles, application: app,
        graph: relevantGraph, settings: { ...tooling, root: repositoryRoot, resolverContext: options.resolverContext } });
      const fastifyEvaluation: Evaluation = evaluateFastifyArchitecture({ application: app, facts: fastifyFacts, testPaths,
        knipEntries: knipFacts.entries, files: productionFiles, ignored: ignoredRequiredFiles });
      const runtime = evaluateServerRuntime({ application: app, facts: { ...runtimeFacts, files: productionFiles }, graph: relevantGraph,
        ignored: ignoredRequiredFiles });
      const storageFacts = collectServerStorageFacts({ root: repositoryRoot, files: productionFiles, application: app });
      const storageEvaluation: Evaluation = evaluateServerStorage({ application: app, facts: storageFacts });
      const findings = [...evaluation.findings, ...fastifyEvaluation.findings, ...runtime.findings, ...storageEvaluation.findings];
      const projected = projectServerFindings({ findings, applicationsForRules, app, tooling, repositoryRoot });
      const { findingsWithApplications } = projected;
      diagnostics.push(...projected.diagnostics);
      errors.push(...serverSourceErrors({ effectFacts, fastifyFacts, runtimeFacts, knipFacts, eligibleFiles, owner }));
      const failedPaths = effectFacts.errors.map((error) => error.field).filter(Boolean);
      const portAdapterUnknown = new Set<object>(portsAndAdapters.unknown ?? []);
      const evaluationUnknown = evaluation.unknown.filter((entry) => !portAdapterUnknown.has(entry));
      recordServerRuleExecutions({ applicationsForRules, fastifyFacts, knipFacts, portBindingResults, productionFiles, files, tooling,
        app, repositoryRoot, inventory, graph, effectFacts, evaluationUnknown, portsAndAdapters, runtimeFacts, operations, runtime,
        storageEvaluation, appUnknown, sourceUnknown, fastifyEvaluation, execution, owner, failedPaths });
      const { openapi, openapiUnknown } = serverOpenapiUnknown(app);
      const appEvidenceUnknown = [
        ...appUnknown,
        ...sourceUnknown,
        ...(effectFacts.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portsAndAdapters.unknown ?? []).map((entry) => ({ ...entry, applicationId: app.id })),
        ...(portRealization.unknown ?? []),
        ...storageEvaluation.unknown,
        ...evaluationUnknown.map((entry) => ({ ...entry, applicationId: app.id })),
        ...runtime.unknown.filter((entry) => isRuleEnabled({ ...tooling.rules, ...app.rules }, entry.ruleId, entry.path, { root: repositoryRoot }))
          .map((entry) => ({ ...entry, applicationId: app.id })),
        ...[...fastifyFacts.unknown, ...fastifyEvaluation.unknown, ...knipFacts.unknown].map((entry) => ({ ...entry, applicationId: app.id })),
        ...openapiUnknown,
      ];
      unknown.push(...appEvidenceUnknown);
      appResults.push({ id: app.id, owner, status: serverObservationStatus(Boolean(effectFacts.errors.length || fastifyFacts.errors.length || knipFacts.errors.length || runtimeFacts.errors.length),
          Boolean(appEvidenceUnknown.length || portsAndAdapters.status === "unknown")),
        findings: findingsWithApplications, unknown: appEvidenceUnknown,
        storage: storageFacts,
        ...(app.architecture.fastify ? { fastify: { ...fastifyFacts, ...(openapi ? { openapi } : {}) } } : {}),
        ...(app.architecture.schedule || runtimeFacts.schedule.registrations.length ? { schedule: runtimeFacts.schedule } : {}),
        ...(app.architecture.workers || runtimeFacts.workers.registrations.length ? { workers: runtimeFacts.workers } : {}) });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ stage: "server-architecture", code: "provider-error", message, owner });
      for (const application of applicationsForRules) execution.push(recordServerExecution({ ruleId: application.ruleId, ruleApplicationId: application.id,
        owner: application.repositoryOwner ?? owner,
        status: "failed", paths: files.filter((file) => (application.paths ?? []).some((scopePath) => inside(scopePath, file))),
        description: `Server architecture evaluation failed for ${app.id}.`, error: message }));
      unknown.push({ applicationId: app.id, reason: message });
      appResults.push({ id: app.id, owner, status: "error", findings: [], unknown: [{ reason: message }] });
    }
  }

  return { diagnostics, errors, execution, unknown, limitations: serverLimitations(selected, applications), server: {
    portsAndAdapters: mergePortGraphs(selected ? portGraphs : []), applications: appResults,
  } };
}
