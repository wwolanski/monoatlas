import type { EvidenceConfig, Inventory } from "#src/features/analysis/composition/evidence-applications.types.js";

interface Work {
  workId: string;
  id: string;
  context?: { ownerWorkspaceIds?: string[]; clientPart?: string; toolPart?: string; job?: { projectId: string } };
}

export interface PlanningInput {
  config: EvidenceConfig;
  command: string;
  eslintArgs: string[];
  inventory: Inventory;
  projects: { path: string; workspaceId: string }[];
  scope: { full: boolean; selectedWorkspaceIds: string[] };
  toolchain?: { providers: { name: string; project?: string; compatible?: boolean | null; status?: string }[] };
  projectRecords?: readonly { executor: { provider?: string; project?: string }; status: string }[];
  work: Work[];
}
