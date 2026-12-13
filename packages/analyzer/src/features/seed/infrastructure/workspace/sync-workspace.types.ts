export interface FileChange {
  file: string;
  field: string;
  before?: unknown;
  after: unknown;
  action?: "create";
}

export interface Preserved {
  file: string;
  field: string;
  workspace?: string;
  reason?: "removed-workspace-config-preserved";
}
