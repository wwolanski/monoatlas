import type { ProviderHandle, ProviderLaunch } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { Stage, WorkspaceOperations } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import { createRunProvider } from "#src/features/analysis/application/run-provider.js";
import type { ScheduledTask } from "#src/features/analysis/composition/provider-cache.types.js";
import { recordProviderObservations } from "#src/features/analysis/composition/provider-observations.js";
import { runWorkspaceClientAnalysis } from "#src/features/analysis/composition/workspace-client-analysis.js";
import { runWorkspaceServerAnalysis } from "#src/features/analysis/composition/workspace-server-analysis.js";
import { runWorkspaceSystemAnalysis } from "#src/features/analysis/composition/workspace-system-analysis.js";
import { runWorkspaceTools } from "#src/features/analysis/composition/workspace-tools.js";
import { isProviderOutput } from "#src/features/analysis/domain/provider-protocol.js";
import { measureAnalysisStage } from "#src/features/analysis/infrastructure/repository/analysis-measurement.js";
import { runWorkspaceTypecheckProject } from "#src/features/analysis/infrastructure/typescript/typecheck-project.js";
import { runWorkspaceTestingProvider } from "#src/features/testing/workspace.js";

export const providerOperations = {
  runTools: runWorkspaceTools,
  runClients: runWorkspaceClientAnalysis,
  runServers: runWorkspaceServerAnalysis,
  runSystem: runWorkspaceSystemAnalysis,
  runTesting: (context: Parameters<NonNullable<WorkspaceOperations["runTesting"]>>[0]): ReturnType<typeof runWorkspaceTestingProvider> =>
    runWorkspaceTestingProvider(context as typeof context & Parameters<typeof runWorkspaceTestingProvider>[0]),
  runTypecheckProject: runWorkspaceTypecheckProject,
};
type LocalContext = Record<string, unknown> & { signal: AbortSignal; timeoutMs: number };
// The queue uses serializable descriptors. Restore the selected provider's
// concrete context only at the dispatch boundary.
function localOperation<Context extends object>(run: (context: Context) => unknown) {
  return (context: LocalContext) => run(context as LocalContext & Context);
}

export const runProvider = createRunProvider<LocalContext, unknown>({
  runTools: localOperation(providerOperations.runTools),
  runClients: localOperation(providerOperations.runClients),
  runServers: localOperation(providerOperations.runServers),
  runSystem: localOperation(providerOperations.runSystem),
  runTesting: localOperation(providerOperations.runTesting),
  runTypecheckProject: localOperation(providerOperations.runTypecheckProject),
});


export function localHandle({ task, signal, timeoutMs }: ProviderLaunch, invoke: typeof runProvider): ProviderHandle {
  const stages: Stage[] = [];
  const startedAtMs = performance.now();
  const promise = Promise.resolve().then(async () => {
    if (signal.aborted) throw new Error("Provider cancelled before dispatch.");
    const output = await measureAnalysisStage(task.id, () => invoke(task.id, { ...task.context, timeoutMs, signal }), stages);
    if (invoke === runProvider && !isProviderOutput(task.id, task.context, output)) {
      return { id: task.id, error: { code: "PROVIDER_PROTOCOL", message: "Invalid provider response." } };
    }
    return { id: task.id, output: recordProviderObservations(task.id, (task as ScheduledTask).context ?? {}, output), performance: { ...stages[0], startedAtMs } };
  }).catch((error: unknown) => ({ id: task.id, error: { code: "provider-error", message: error instanceof Error ? error.message : String(error) } }));
  return { promise, cleanup: promise.then(() => undefined), cancel() {} };
}
