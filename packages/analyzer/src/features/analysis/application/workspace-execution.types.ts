import type { PreparedProviders, ProviderOutput, WorkspaceContext, WorkspaceError, WorkspaceReply } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { WorkspaceReadPlan, StoppedWorkspace } from "#src/features/analysis/application/workspace-plan.types.js";

export interface FixOutcome {
  errors: Omit<WorkspaceError, "stage">[];
  interrupted: boolean;
}

export interface WorkspaceReadResult {
  kind: "completed";
  context: WorkspaceContext;
  plan: WorkspaceReadPlan;
  preparedProviders?: PreparedProviders;
  repository?: ProviderOutput & { portsAndAdapters?: object };
  extensions?: ProviderOutput;
  replies: WorkspaceReply[];
  fix?: FixOutcome;
}

export type WorkspaceExecutionResult = WorkspaceReadResult | { kind: "stopped"; context: WorkspaceContext; stopped: StoppedWorkspace; fix: FixOutcome };
