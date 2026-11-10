
import type { ArchitectureReferenceNode, SeedProject } from "@repoatlas/analyzer/architecture";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";
import type { ReactElement, ReactNode } from "react";

export interface ArchitectureExplorerProps {
  policyProjectionNotice?: string | null;
  onDismissPolicyProjectionNotice?: () => void;
  policySelection?: { effectId: string; owner: string } | null;
  onPolicySelectionChange?: (selection: { effectId: string; owner: string } | null) => void;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
  project: Pick<SeedProject, "entries" | "references">;
  contractNodes?: readonly ArchitectureReferenceNode[];
  contextId?: string;
  onSelectPath?: (path: string) => void;
  repositoryInspector?: ReactNode;
  activeFeatureName: string;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
  contractChangesAction?: ReactNode;
  featureCount: number;
  renderRuleReference: RenderRuleReference;
  renderWorkspace: (slots: WorkspaceSlots) => ReactElement;
}
