
import type { SeedProject } from "@repoatlas/analyzer/architecture";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";
import type { ReactElement, ReactNode } from "react";

export interface ArchitectureExplorerProps {
  project: SeedProject;
  activeFeatureName: string;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
  featureCount: number;
  renderRuleReference: (code: string) => ReactNode;
  renderWorkspace: (slots: WorkspaceSlots) => ReactElement;
}
