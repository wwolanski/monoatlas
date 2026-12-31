import type {
  WorkspaceError, WorkspaceGraph, WorkspaceInventory, WorkspaceOperations, WorkspaceReport, WorkspaceScope,
} from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";

type Toolchain = NonNullable<WorkspaceReport["toolchain"]>;

export type Measure = <T>(name: string, operation: () => T) => T;

export interface ObservationData {
  configuration: WorkspaceReport["configuration"];
  errors: WorkspaceError[];
  records: WorkspaceReport["execution"]["records"];
  workspace?: WorkspaceInventory;
  graph?: WorkspaceGraph;
  scope?: WorkspaceScope;
  toolchain?: Toolchain;
}

export interface WorkspaceObservation extends ObservationData {
  workspace: WorkspaceInventory;
  graph: WorkspaceGraph;
  scope: WorkspaceScope;
  before: string;
  discovered: ReturnType<WorkspaceOperations["discoverProjects"]>;
  selected: boolean;
  codeGraphSelected: boolean;
  lintFiles?: ReadonlySet<string>;
  deferredSymlinkIssues: WorkspaceInventory["issues"];
  executionToolchain?: Toolchain;
  testingErrorIndex: number;
}

export interface WorkspaceReadObservation extends WorkspaceObservation {
  semanticObservation?: ReturnType<NonNullable<WorkspaceOperations["observeSemanticPortTypes"]>>;
  observedPaths: string[];
  observedBefore?: string;
}
