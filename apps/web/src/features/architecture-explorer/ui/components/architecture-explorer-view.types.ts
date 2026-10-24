
import type { SeedProject } from "@repoatlas/analyzer/architecture";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";
import type { ReactElement, ReactNode } from "react";

export interface ArchitectureExplorerProps {
  policyProjectionNotice?: string | null;
  onDismissPolicyProjectionNotice?: () => void;
  policySelection?: { effectId: string; owner: string } | null;
  onPolicySelectionChange?: (selection: { effectId: string; owner: string } | null) => void;
  onConfigureDecision?: (decisionId: string, owner: string) => void;
  project: SeedProject;
  activeFeatureName: string;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
  contractChangesAction?: ReactNode;
  featureCount: number;
  renderRuleReference: (code: string) => ReactNode;
  renderWorkspace: (slots: WorkspaceSlots) => ReactElement;
}
