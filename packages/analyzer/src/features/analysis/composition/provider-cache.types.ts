import type { ProviderTask } from "#src/features/analysis/application/ports/out/types/provider-launch-port.js";
import type { WorkspaceContext, WorkspaceRecord, WorkspaceScope } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";

export interface ScheduledTask extends ProviderTask {
  context: Record<string, unknown> & {
    config?: WorkspaceContext["config"];
    command?: string;
    analysisScope?: WorkspaceScope;
    expectedRecordIds?: string[];
    ownerWorkspaceIds?: string[];
    clientPart?: string;
    toolPart?: string;
    job?: { projectId: string };
    inputDigest?: string;
  };
  weight?: number;
}

export interface CachedOutput {
  errors?: unknown[];
  execution?: WorkspaceRecord[];
  records?: WorkspaceRecord[];
  record?: WorkspaceRecord;
  performance?: { stages: unknown[] };
  syntaxCache?: unknown;
}
