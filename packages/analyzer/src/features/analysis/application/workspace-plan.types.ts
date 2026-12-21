import type { PreparedProviders, ProviderContext, WorkspaceOperations, WorkspaceReport } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { ObservationData, WorkspaceObservation, WorkspaceReadObservation } from "#src/features/analysis/application/workspace-observation.types.js";

type Performance = WorkspaceReport["performance"];
type Dispatch = Parameters<NonNullable<WorkspaceOperations["runProviders"]>>[0];
type TestingContext = Parameters<NonNullable<WorkspaceOperations["runTesting"]>>[0];

export interface WorkspaceReadPlan {
  kind: "read";
  observation: WorkspaceReadObservation;
  performance: Performance;
  baseContext: ProviderContext;
  testingContext: TestingContext | null;
  request: Dispatch;
}

export interface WorkspaceFixPlan {
  kind: "fix";
  observation: WorkspaceObservation;
  performance: Performance;
  context: ProviderContext;
  groups: readonly ["tools", "clients"];
}

export type StoppedWorkspace = { kind: "stopped"; data: ObservationData; performance: Performance };
export type ReadyWorkspace = { kind: "ready"; plan: WorkspaceReadPlan | WorkspaceFixPlan; preparedProviders?: PreparedProviders };
