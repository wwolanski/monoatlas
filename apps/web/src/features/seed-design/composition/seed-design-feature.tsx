import { compareArchitectureTransitions, resolveArchitecturePolicyModel } from "@repoatlas/analyzer/architecture";
import { createRepositoryDesign } from "@repoatlas/analyzer/architecture";
import { useMemo, type ReactElement, type ReactNode } from "react";
import { useContext } from "react";
import { useStore } from "zustand";

import { workspaceOwners, owningWorkspace } from "@web/shared/ui/architecture/model/workspace-owners.js";


import { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { repositoryExplorerProject } from "@web/features/seed-design/application/use-cases/repository-explorer-project.js";
import { createBrowserWorkspaceDraftStorage } from "@web/features/seed-design/infrastructure/storage/workspace-draft-storage.js";
import { Configuration } from "@web/features/seed-design/ui/components/configuration/configuration-panel.js";
import { SeedDialog } from "@web/features/seed-design/ui/components/export/seed-dialog.js";
import { RepositoryApplicationContract } from "@web/features/seed-design/ui/components/repository/repository-application-contract.js";
import { RepositoryOwnerEditor } from "@web/features/seed-design/ui/components/repository/repository-owner-editor.js";
import { RepositoryWorkspaceControls } from "@web/features/seed-design/ui/components/repository/repository-workspace-controls.js";
import { StructureSidebar } from "@web/features/seed-design/ui/components/repository/structure-sidebar.js";
import { useSeedDesign } from "@web/features/seed-design/ui/hooks/application-state/use-seed-design.js";
import { usePolicyNavigation } from "@web/features/seed-design/ui/hooks/ui-state/use-policy-navigation.js";
import { useWorkspaceDraft } from "@web/features/seed-design/ui/hooks/use-workspace-draft.js";
import type { WorkspaceDraftPersistence } from "@web/features/seed-design/ui/hooks/workspace-draft.types.js";
import { describeSeedEdit } from "@web/features/seed-design/ui/model/seed-edit-presentation.js";
import { SeedDesignContext } from "@web/features/seed-design/ui/providers/application-state/seed-design-context.js";

import type { ArchitectureChangeComparison, ArchitecturePolicyModel, ArchitectureReferenceNode, RepositoryDesign, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, SeedProject } from "@repoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

interface SeedWorkspace {
  project: Pick<SeedProject, "entries" | "references">;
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
  sidebar: ReactNode;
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
interface SeedDesignFeatureProps { onOpenSeed?: (design: RepositoryDesign) => void; children: (workspace: SeedWorkspace) => ReactNode; renderRuleReference?: RenderRuleReference; }

function SeedDesignWorkspace({ children, renderRuleReference, onOpenSeed, persistence }: SeedDesignFeatureProps & { persistence: WorkspaceDraftPersistence }): ReactNode {
  const state = useSeedDesign();
  const store = useContext(SeedDesignContext);
  if (!store) throw new Error("Structure requires SeedDesignProvider.");
  const repository = useStore(store, (value) => value.repository);
  const actions = useStore(store, (value) => value.repositoryActions);
  const explorer = useMemo(() => repositoryExplorerProject(repository, state.project), [repository, state.project]);
  const policyModel = useMemo(() => resolveArchitecturePolicyModel({ references: explorer.project.references }), [explorer.project.references]);
  const contractEdit = useMemo(() => describeSeedEdit(state.lastChange), [state.lastChange]);
  const contractTransitions = useMemo(() => {
    const change = state.lastChange;
    if (!change || change.after.error) return [];
    const contract = (projection: typeof change.before) => ({
      architecture: projection.design.architecture,
      applications: projection.design.applications,
      paths: projection.design.paths,
      scaffolding: { version: 1, selection: projection.design.selection },
    });
    const before = contract(change.before);
    const after = contract(change.after);
    const featureNames = [...new Set([...change.before.design.featureNames, ...change.after.design.featureNames])];
    return compareArchitectureTransitions({ before, after, featureNames });
  }, [state.lastChange]);
  const owners = useMemo(() => workspaceOwners(repository.reference), [repository.reference]);
  const activeOwner = owningWorkspace(owners, repository.selectedPath);
  const contextId = repository.activeApplicationId ? `application:${repository.activeApplicationId}`
    : activeOwner ? `${activeOwner.kind}:${activeOwner.id}` : "repository";
  const navigation = usePolicyNavigation(state.setActiveFeatureName, policyModel, state.activeFeatureName, contextId);
  const reference = state.project.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.owner === state.activeFeatureName)) ?? state.project.references[0];
  const error = repository.error ?? (repository.clientEditable ? state.projectionError : null);
  return <RepositoryWorkspaceControls owners={owners} activeOwnerRoot={activeOwner?.root} persistence={persistence} config={repository.config} reference={repository.reference} selectedPath={repository.selectedPath}
    text={repository.text} notice={repository.notice} error={error} onSelectPath={actions.selectPath} onEdit={actions.edit} onReplaceText={actions.replaceText} onImportText={actions.importText}>{({ scopeControl, saveStatus, repositoryActions }) => {
  const sidebar = <StructureSidebar client={repository.clientEditable} disabled={Boolean(repository.error)} scopeControl={scopeControl} saveStatus={saveStatus}>
    {repository.clientEditable && reference ? <Configuration key={repository.activeApplicationId ? repository.config.applications[repository.activeApplicationId].workspaceId : contextId} {...state} {...navigation} renderRuleReference={renderRuleReference} policyModel={policyModel} featureName={state.activeFeatureName}
    repositoryWorkspace repositoryInvalid={Boolean(repository.error)} repositoryScopeControl={scopeControl} repositorySaveStatus={saveStatus}
    applicationContract={repository.activeApplicationId ? <RepositoryApplicationContract key={repository.activeApplicationId} config={repository.config} applicationId={repository.activeApplicationId} onEdit={actions.edit} /> : null}
    previousProject={state.lastChange?.before.project}
    setFeatureName={(name) => state.renameFeature(state.activeFeatureName, name)} selectFeatureName={state.setActiveFeatureName}
    reference={reference} decisionRecord={reference.decisionRecord} /> :
      <RepositoryOwnerEditor key={activeOwner?.kind === "node-server" ? contextId + ":" + activeOwner.root : `${activeOwner?.root}:${repository.reference.fingerprint}`} config={repository.config} reference={repository.reference} owner={activeOwner} inspection={repository.inspection} onSelect={actions.selectPath} onEdit={actions.edit} />
    }
  </StructureSidebar>;
  return children({ ...explorer, contextId, workspaceOwners: owners, activeOwnerRoot: activeOwner?.root, selectedPath: repository.selectedPath, onSelectPath: actions.selectPath, repositoryActions,
    repositoryInspection: repository.inspection, repositoryReference: repository.reference,
    repositoryConfig: repository.config, repositoryBaseline: repository.baseline, repositoryValid: !error,
    activeFeatureName: state.activeFeatureName, featureCount: repository.reference.applications.reduce((sum, app) => sum + app.units.length, 0),
    projectionError: error ?? repository.seedError, sidebar, policyModel, contractEdit, contractTransitions,
    policySelection: navigation.policySelection, onPolicySelectionChange: navigation.onPolicySelectionChange, onConfigureDecision: navigation.onConfigureDecision,
    policyProjectionNotice: navigation.policyProjectionNotice, onDismissPolicyProjectionNotice: navigation.onDismissPolicyProjectionNotice,
    exportAction: <SeedDialog selectedPath={repository.selectedPath} activeRoot={activeOwner?.root} onOpenSeed={onOpenSeed} design={createRepositoryDesign(repository.config)} project={repository.seedProject} disabled={Boolean(error)} /> });
  }}</RepositoryWorkspaceControls>;
}

export function SeedDesignFeature({ children, renderRuleReference, onOpenSeed }: SeedDesignFeatureProps): ReactElement {
  const storage = useMemo(() => createBrowserWorkspaceDraftStorage(), []);
  const { store, persistence } = useWorkspaceDraft(storage, createSeedDesignStore);
  return <SeedDesignContext value={store}><SeedDesignWorkspace onOpenSeed={onOpenSeed} persistence={persistence} renderRuleReference={renderRuleReference}>{children}</SeedDesignWorkspace></SeedDesignContext>;
}
