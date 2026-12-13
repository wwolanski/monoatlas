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
  cacheInput?: string;
  skipWrite?: boolean;
  lintSnapshot?: { key: string; inputs: Map<string, string>; isolated: Set<string> };
  weight?: number;
}

export interface CachedOutput {
  observation?: string;
  lintGroups?: unknown;
  errors?: unknown[];
  execution?: WorkspaceRecord[];
  records?: WorkspaceRecord[];
  record?: WorkspaceRecord;
  performance?: { stages: unknown[] };
  syntaxCache?: unknown;
}
