import type { AnalysisReviewProjection, ArchitectureReferenceNode, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, SeedProject } from "@monoatlas/analyzer/architecture";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";
import type { LearnWorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";
import type { ReactElement, ReactNode } from "react";

export interface ArchitectureExplorerProps {
  analysisProjection?: AnalysisReviewProjection | null;
  policyProjectionNotice?: string | null;
  onDismissPolicyProjectionNotice?: () => void;
  policySelection?: { effectId: string; owner: string } | null;
  onPolicySelectionChange?: (selection: { effectId: string; owner: string } | null) => void;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
  project: Pick<SeedProject, "entries" | "references">;
  contractNodes?: readonly ArchitectureReferenceNode[];
  contextId?: string;
  workspaceOwners?: ReadonlyMap<string, WorkspaceOwner>;
  activeOwnerRoot?: string;
  selectedPath?: string;
  onSelectPath?: (path: string) => void;
  repositoryValid?: boolean;
  repositoryConfig?: RepositoryModelConfig;
  repositoryInspection?: RepositoryModelInspection;
  repositoryReference?: RepositoryModelReference;
  activeFeatureName: string;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
  contractChangesAction?: ReactNode;
  featureCount: number;
  renderRuleReference: RenderRuleReference;
  renderWorkspace: (slots: LearnWorkspaceSlots) => ReactElement;
}
