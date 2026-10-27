import { resolveArchitecturePolicyModel } from "@repoatlas/analyzer/architecture";
import { useMemo, type ReactElement, type ReactNode } from "react";

import { EmptyState } from "@web/shared/ui/components/fields.js";

import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";
import { SeedDialog } from "@web/features/seed-design/ui/components/export/seed-dialog.js";
import { useSeedDesign } from "@web/features/seed-design/ui/hooks/application-state/use-seed-design.js";
import { usePolicyNavigation } from "@web/features/seed-design/ui/hooks/ui-state/use-policy-navigation.js";
import { describeSeedEdit } from "@web/features/seed-design/ui/model/seed-edit-presentation.js";
import { SeedDesignProvider } from "@web/features/seed-design/ui/providers/application-state/seed-design-provider.js";

import type { ArchitecturePolicyModel, SeedProject } from "@repoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

interface SeedWorkspace {
  project: SeedProject;
  activeFeatureName: string;
  featureCount: number;
  projectionError: string | null;
  sidebar: ReactNode;
  exportAction: ReactNode;
  policyModel: ArchitecturePolicyModel;
  contractEdit: ArchitectureEdit | null;
  policySelection: { effectId: string; owner: string } | null;
  onPolicySelectionChange: (selection: { effectId: string; owner: string } | null) => void;
  onConfigureDecision: (decisionId: string, owner: string) => void;
  policyProjectionNotice: string | null;
  onDismissPolicyProjectionNotice: () => void;
}
interface SeedDesignFeatureProps { children: (workspace: SeedWorkspace) => ReactNode; renderRuleReference?: RenderRuleReference; }

function SeedDesignWorkspace({ children, renderRuleReference }: SeedDesignFeatureProps): ReactNode {
  const state = useSeedDesign();
  const policyModel = useMemo(() => resolveArchitecturePolicyModel({ references: state.project.references }), [state.project.references]);
  const contractEdit = useMemo(() => describeSeedEdit(state.lastChange), [state.lastChange]);
  const navigation = usePolicyNavigation(state.setActiveFeatureName, policyModel, state.activeFeatureName);
  const reference = state.project.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.owner === state.activeFeatureName)) ?? state.project.references[0];
  const sidebar = reference ? <Configuration {...state} {...navigation} renderRuleReference={renderRuleReference} policyModel={policyModel} featureName={state.activeFeatureName}
    previousProject={state.lastChange?.before.project}
    setFeatureName={(name) => state.renameFeature(state.activeFeatureName, name)} selectFeatureName={state.setActiveFeatureName}
    reference={reference} decisionRecord={reference.decisionRecord} /> : <EmptyState title="No architecture">Configure a feature to begin.</EmptyState>;
  return children({ project: state.project, activeFeatureName: state.activeFeatureName, featureCount: state.design.featureNames.length,
    projectionError: state.projectionError, sidebar, policyModel, contractEdit,
    policySelection: navigation.policySelection, onPolicySelectionChange: navigation.onPolicySelectionChange, onConfigureDecision: navigation.onConfigureDecision,
    policyProjectionNotice: navigation.policyProjectionNotice, onDismissPolicyProjectionNotice: navigation.onDismissPolicyProjectionNotice,
    exportAction: <SeedDialog design={state.design} project={state.project} disabled={!state.valid} /> });
}

export function SeedDesignFeature({ children, renderRuleReference }: SeedDesignFeatureProps): ReactElement {
  return <SeedDesignProvider><SeedDesignWorkspace renderRuleReference={renderRuleReference}>{children}</SeedDesignWorkspace></SeedDesignProvider>;
}
