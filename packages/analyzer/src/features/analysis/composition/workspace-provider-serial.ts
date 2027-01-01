import { createRequire } from "node:module";

import type { WorkspaceOperations, WorkspaceReply } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkspaceRuntime } from "#src/features/analysis/composition/analysis.types.js";
import { scheduleProviderWork } from "#src/features/analysis/composition/workflow-state/work-scheduler.js";
import { localHandle, runProvider } from "#src/features/analysis/composition/workspace-provider-dispatch.js";
import { executionSettings } from "#src/features/analysis/domain/provider-capacity.js";
import { identifyWork } from "#src/features/analysis/domain/work-plan.js";
import { startWorker } from "#src/features/analysis/infrastructure/adapters/out/repository/provider-pool-adapter.js";
import { cacheDigest } from "#src/features/repository/cache.js";

const workerURL = createRequire(import.meta.url).resolve("#src/features/analysis/composition/workspace-provider-worker.js");
export function createSerialProviderRunner(runtime: WorkspaceRuntime): WorkspaceOperations["runProviders"] {
  return async ({ tasks, execution, signal }) => {
      const settings = executionSettings(execution);
      const identities = identifyWork(tasks.map(({id}) => ({id, context:{}})), "write", cacheDigest);
      return scheduleProviderWork({ tasks: tasks.map((task, index) => ({ ...task, context: { ...task.context }, ...identities[index] })), capacity: 1,
        timeoutMs: settings.timeoutMs, signal, runId: runtime.runId,
        launch: (lease) => runtime.isolated || execution !== undefined
          ? startWorker({ ...lease, settings, workerURL, supervisor: runtime.supervisor }) : localHandle(lease, runProvider) }) as Promise<WorkspaceReply[]>;
  };
}
