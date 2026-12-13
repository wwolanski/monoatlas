export interface WorkspaceOwner {
  kind: string;
  workspaceId?: string;
  applicationId?: string;
  unitId?: string;
  technicalId?: string;
  packageId?: string;
}

export type Owner = WorkspaceOwner | string | null | undefined;

export interface Executor {
  provider: string;
  integration?: string;
  rule: string;
  ruleId?: string;
  project?: string;
  version?: string;
}

export interface ExecutionRecord {
  owner?: Owner;
  executor: Executor;
  ruleId?: string;
  status: string;
  scope: { kind?: string; coverage: string; paths?: string[]; projects?: string[]; description?: string };
  error?: string | { code?: string; message?: string; hint?: string } | null;
}
