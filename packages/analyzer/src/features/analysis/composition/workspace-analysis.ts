
import { executeWorkspace, planWorkspace } from "#src/features/analysis/application/analyze-workspace.js";
import { finalizeWorkspace } from "#src/features/analysis/application/finalize-workspace.js";
import type { WorkspaceContext, WorkspaceReport } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import type { PreparedRepositoryWorkspace } from "#src/features/analysis/composition/workspace-analysis.types.js";
import { workspaceCache } from "#src/features/analysis/composition/workspace-cache.js";
import { createWorkspaceOperations } from "#src/features/analysis/composition/workspace-operations.js";
import { admittedWorkerCount } from "#src/features/analysis/domain/provider-capacity.js";
import type { AnalysisOptions } from "#src/features/analysis/domain/run-options.types.js";
import { checkResources } from "#src/features/analysis/infrastructure/repository/check-resources.js";
import { projectOwnerArchitectureChoices } from "#src/features/architecture/inspection.js";
import { defaultImportFactsCacheDirectory } from "#src/features/repository/resolver.js";


type Resources = ReturnType<typeof checkResources>["resources"] & { capacity?: number };


/** Bind the explicit application phases to the repository lifecycle. */
export function prepareRepositoryWorkspace(context: WorkspaceContext, onCheckResources: AnalysisOptions["onCheckResources"], runtime: WorkspaceRuntime): PreparedRepositoryWorkspace {
  const plan: { execution: NonNullable<AnalysisOptions["execution"]> & Required<Omit<NonNullable<AnalysisOptions["execution"]>, "timeoutMs">>; resources: Resources } | null = context.command === "check" && context.cacheDirectory !== null &&
    (context.execution === undefined || (context.execution && typeof context.execution === "object" && !Array.isArray(context.execution)))
    ? checkResources(context.execution) : null;
  if (plan) {
    context = { ...context, execution: plan.execution };
    onCheckResources?.({ ...plan.resources, capacity: admittedWorkerCount(plan.execution) }, context.config.tooling.tools.output.format);
  }
  const state = workspaceCache(context);
  const { cache } = state;
  runtime.close = () => cache?.close();
  if (context.command === "check" && (!context.scope || String(context.scope.mode) === "full") && context.cacheDirectory === undefined) {
    context = { ...context, cacheDirectory: defaultImportFactsCacheDirectory(context.root) };
  }
  const operations = createWorkspaceOperations(context, runtime, plan?.resources, state);
  const prepared = planWorkspace(operations, context);
  const project = (report: WorkspaceReport) => {
    if (plan?.resources.capacity) report.performance.resources = { ...plan.resources, capacity: plan.resources.capacity };
    const choices = projectOwnerArchitectureChoices({ applications: context.config.model.applications,
      packages: context.config.model.packages, config: context.config,
      authored: context.config.ownerConfigurationVersion === 2 || context.config.ownerConfigurationVersion === 3 });
    return { ...report, ownerChoices: { apiVersion: "monoatlas.owner-architecture-choices-report/v1",
      applications: choices.applications, packages: choices.packages } };
  };
  if (prepared.kind === "stopped") return { kind: "stopped", report: project(prepared.report) };
  return { kind: "ready", execute: () => executeWorkspace(operations, context, prepared),
    finalize: (execution) => project(finalizeWorkspace(operations, execution)) };
}
