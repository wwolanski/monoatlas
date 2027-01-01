import path from "node:path";

import { workspaceCommandFlags } from "#src/features/analysis/application/command-selection.js";
import type { WorkspaceProject } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { analysisStages } from "#src/features/analysis/application/stages.js";
import { resolverOptions } from "#src/features/analysis/composition/workspace-cache.js";
import { recordClientExecution } from "#src/features/analysis/composition/workspace-client-execution.js";
import { cleanExecutor, providerForStage, rebaseDiagnostic, stageScope } from "#src/features/analysis/composition/workspace-client-providers.js";
import type { ClientAnalysis, ClientInput, ClientNativeState, Evidence, LocalReferences, ProjectedClientConfig, ScopedConfig } from "#src/features/analysis/composition/workspace-client.types.js";
import type { ResolvedRepositoryApplication } from "#src/features/architecture/index.js";
import type { extensionRuleApplications } from "#src/features/architecture/inspection.js";
import { isIgnoredPath } from "#src/features/configuration/index.js";
import { classifyTestFile, ruleApplicationReferences } from "#src/features/repository/observations.js";
import type { createResolverContext } from "#src/features/repository/resolver.js";
import { createWorkspaceResolver } from "#src/features/repository/workspace.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { executorProducer } from "#src/features/rules/index.js";

const relative = (root: string, target: string) => path.relative(root, target).split(path.sep).join("/");
interface ClientNativeContext {
  repositoryRoot: string; ownerRoot: string; application: ResolvedRepositoryApplication; owner: NonNullable<ResolvedRepositoryApplication["owner"]>;
  config: ClientInput["config"]; inventory: ClientInput["inventory"]; projects: WorkspaceProject[];
  clientConfig: ProjectedClientConfig; scopedConfig: ScopedConfig; appProjects: WorkspaceProject[]; clientFiles: string[];
  typeSourceFiles: string[]; eligibleTypeFiles: string[]; nativeSelected: boolean; typeLocalitySelected: boolean;
  realizationApplications: ReturnType<typeof extensionRuleApplications>; command: NonNullable<ClientInput["command"]>; eslintArgs: string[];
  analysisScope: ClientInput["analysisScope"]; resolverContext: ReturnType<typeof createResolverContext>;
  localReferences: LocalReferences; diagnostics: ClientAnalysis["diagnostics"]; errors: ClientAnalysis["errors"];
  execution: ClientAnalysis["execution"]; write: (message: string) => void; state: ClientNativeState;
}

export function runClientNativeStages({ repositoryRoot, ownerRoot, application, owner, config, inventory, projects, clientConfig,
  scopedConfig, appProjects, clientFiles, typeSourceFiles, eligibleTypeFiles, nativeSelected, typeLocalitySelected,
  realizationApplications, command, eslintArgs, analysisScope, resolverContext, localReferences, diagnostics, errors, execution, write, state }: ClientNativeContext): void {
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
        for (const executor of stage.executors) execution.push(recordClientExecution({ executor, ruleId: executor.ruleId,
          application: { ...application, owner }, status: "not-applicable", description: "This client has no architecture profile to evaluate." }));
        continue;
      }
      write(`\n=== ${stage.id} (${application.id}) ===`);
      const active = stage.executors.map((executor) => ({ ...executor, control: executor.ruleId ? getRuleControl(scopedConfig.rules, executor.ruleId) : null }));
      for (const item of active.filter(({ control, rule }) => control && !control.enabled && rule !== "port-realization")) {
        const executor = cleanExecutor(item);
        execution.push(recordClientExecution({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: "disabled",
          description: `Rule ${item.ruleId} is disabled for application ${application.id}.` }));
      }
      const executors = active.filter(({ control, rule }) => !control || control.enabled || rule === "port-realization").map(cleanExecutor);
      if (!executors.length) continue;
      if (stage.id === "type-locality") {
        if (!typeSourceFiles.length) {
          for (const executor of executors) execution.push(recordClientExecution({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "not-applicable",
            description: "The application has no owned TypeScript source files." }));
          continue;
        }
        if (!appProjects.length || !eligibleTypeFiles.length) {
          const message = !appProjects.length
            ? `Application ${application.id} has TypeScript source files but no explicitly owned TypeScript project.`
            : `Application ${application.id} has TypeScript source files that are not included in an explicitly owned TypeScript project.`;
          errors.push({ stage: stage.id, message, owner });
          for (const executor of executors) execution.push(recordClientExecution({ executor, ruleId: executor.ruleId,
            application: { ...application, owner }, status: "failed",
            description: `Execution of ${stage.id} could not establish project coverage for application ${application.id}.`, error: message }));
          continue;
        }
      }
      const evidence: Evidence = {};
      try {
        const ownerPortReferences = stage.id === "port-adapter-bindings" || stage.id === "type-locality"
          ? (state.portReferences ??= ruleApplicationReferences(config)).filter((reference) => reference.applicationId === application.id) : [];
        const ownerPortRealizationApplications = (realizationApplications ?? []).filter(({ repositoryOwner }) =>
          repositoryOwner.workspaceId === application.workspaceId &&
          (repositoryOwner.kind !== "business-unit" || repositoryOwner.applicationId === application.id));
        if (stage.id === "port-adapter-bindings" && inventory.nodes && !state.workspaceResolver) {
          state.workspaceResolver = createWorkspaceResolver(resolverOptions({ root: repositoryRoot, config,
            inventory: { ...inventory, nodes: inventory.nodes, issues: inventory.issues ?? [], excluded: inventory.excluded ?? [] }, projects, resolverContext }));
        }
        const found = providerForStage(stage.id, { root: ownerRoot, repositoryRoot, config: scopedConfig, resolverContext: resolverContext,
          projects: appProjects, localReferences, eligibleFiles: eligibleTypeFiles, requiredFiles: typeSourceFiles,
          ...(stage.id === "port-adapter-bindings" ? {
            executors,
            portRealizationApplications: ownerPortRealizationApplications,
            portRealizationExecution: execution,
            portRealizationFullCheck: command === "check" && analysisScope?.full === true && !workspaceCommandFlags(eslintArgs).checksOnly,
            files: clientFiles.filter((file) => !isIgnoredPath(relative(ownerRoot, file), scopedConfig.ignores) &&
              !classifyTestFile(file, scopedConfig, ownerRoot)),
          } : {}),
          portReferences: ownerPortReferences, resolveTypeSpecifier: state.workspaceResolver?.resolve }, evidence);
        diagnostics.push(...found.map((diagnostic) => rebaseDiagnostic(diagnostic, ownerRoot, clientConfig.ownerRootRelative)));
        for (const executor of executors.filter(({ rule }) => rule !== "port-realization")) {
          const scope = stageScope(stage.id, executor, evidence);
          execution.push(recordClientExecution({ executor, ruleId: executor.ruleId, application: { ...application, owner }, status: scope.status ?? "completed",
            paths: scope.paths.map((file) => stage.id === "port-adapter-bindings" || clientConfig.ownerRootRelative === "."
              ? file : `${clientConfig.ownerRootRelative}/${file}`), coverage: scope.coverage,
            description: `Executed ${stage.id} for application ${application.id}.` }));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ stage: stage.id, message, owner });
        for (const executor of executors) execution.push(recordClientExecution({ executor, ruleId: executor.ruleId,
          application: { ...application, owner }, status: "failed", description: `Execution of ${stage.id} failed for application ${application.id}.`, error: message }));
      }
    }
}
}
