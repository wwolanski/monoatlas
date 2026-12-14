import type { WorkspaceNode } from "#src/features/analysis/application/ports/out/types/workspace-operations-port.js";
import type { Owner } from "#src/features/analysis/domain/evidence-plan.types.js";

export interface ProjectFailure { stage: string; kind: string; message: string; project?: string; workspaceId?: string; owner?: Owner }

export type ProjectOwner = WorkspaceNode & { workspaceId?: string };

export interface Inventory { nodes: ProjectOwner[] }

export interface CompilerTooling {
  typescript?: { projects?: readonly string[]; lintProject?: string | null };
  tools?: { typecheck?: { projects?: readonly string[]; enabled?: boolean }; output?: object };
}

export type CompilerConfig = CompilerTooling & { tooling?: CompilerTooling };
