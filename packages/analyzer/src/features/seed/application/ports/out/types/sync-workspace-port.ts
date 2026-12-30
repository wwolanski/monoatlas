interface FileChange {
  file: string;
  field: string;
  before?: unknown;
  after: unknown;
  action?: "create" | "format";
}

interface Preserved {
  file: string;
  field: string;
  workspace?: string;
  reason?: "removed-workspace-config-preserved";
}

export interface SyncWorkspaceResult {
  root: string;
  dryRun: boolean;
  changes: FileChange[];
  files: string[];
  preserved: Preserved[];
  baselineMissing: boolean;
}
