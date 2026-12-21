import type { WorkspaceReport } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkspaceExecutionResult } from "#src/features/analysis/application/workspace-execution.types.js";

export type PreparedRepositoryWorkspace = { kind: "stopped"; report: WorkspaceReport } | {
  kind: "ready";
  execute(): Promise<WorkspaceExecutionResult>;
  finalize(execution: WorkspaceExecutionResult): WorkspaceReport;
};
