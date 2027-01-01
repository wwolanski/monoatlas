import type { repositoryExplorerProject } from "@web/features/seed-design/application/use-cases/repository-explorer-project.js";

import type { ArchitectureChangeComparison, ArchitecturePolicyModel, ArchitectureReferenceNode, RepositoryDesign, RepositoryDesignV3, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference } from "@monoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";
import type { ReactNode } from "react";

interface SeedWorkspace {
  project: ReturnType<typeof repositoryExplorerProject>["project"];
  contractNodes?: readonly ArchitectureReferenceNode[];
  contextId: string;
  workspaceOwners: ReadonlyMap<string, WorkspaceOwner>;
  activeOwnerRoot?: string;
  selectedPath: string;
  onSelectPath: (path: string) => void;
  repositoryInspection: RepositoryModelInspection;
  repositoryReference: RepositoryModelReference;
  repositoryConfig: RepositoryModelConfig;
  repositoryBaseline: RepositoryModelConfig;
  repositoryValid: boolean;
  activeFeatureName: string;
  featureCount: number;
  projectionError: string | null;
  historyControl: ReactNode;
  sidebar: ReactNode;
  projectControls: ReactNode;
  repositoryActions: ReactNode;
  exportAction: ReactNode;
  policyModel: ArchitecturePolicyModel;
  contractEdit: ArchitectureEdit | null;
  contractTransitions: readonly ArchitectureChangeComparison[];
  policySelection: { effectId: string; owner: string } | null;
  onPolicySelectionChange: (selection: { effectId: string; owner: string } | null) => void;
  onConfigureDecision: (decisionId: string, owner: string) => void;
  policyProjectionNotice: string | null;
  onDismissPolicyProjectionNotice: () => void;
}
export interface SeedDesignFeatureProps { renderStart?: (content: ReactNode, project: ReactNode) => ReactNode; onOpenSeed?: (design: RepositoryDesign | RepositoryDesignV3) => void; children: (workspace: SeedWorkspace) => ReactNode; renderRuleReference?: RenderRuleReference; }
