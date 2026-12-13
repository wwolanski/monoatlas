import type { WorkspaceNode } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";

export interface ProjectFailure { stage: string; kind: string; message: string; project?: string; workspaceId?: string; owner?: Owner }

export type ProjectOwner = WorkspaceNode & { workspaceId?: string };

export interface Inventory { nodes: ProjectOwner[] }
