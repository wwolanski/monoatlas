import { compareArchitectureTransitions, inspectRepositoryModelPath, resolveArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { useCallback, useMemo, useState, type ReactElement, type ReactNode } from "react";
import { useContext } from "react";
import { useStore } from "zustand";

import { workspaceOwners, owningWorkspace } from "@explorer/shared/ui/architecture/model/workspace-owners.js";


import { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { editSeedDesign } from "@explorer/features/seed-design/application/use-cases/edit-seed-design.js";
import { projectSeedDesign } from "@explorer/features/seed-design/application/use-cases/project-seed-design.js";
import { repositoryExplorerProject } from "@explorer/features/seed-design/application/use-cases/repository-explorer-project.js";
import { BrowserProjects } from "@explorer/features/seed-design/composition/browser-projects.js";
import type { SeedEdit } from "@explorer/features/seed-design/domain/seed-document.types.js";
import type { createBrowserWorkspaceDraftStorage } from "@explorer/features/seed-design/infrastructure/storage/workspace-draft-storage.js";
import { Configuration } from "@explorer/features/seed-design/ui/components/configuration/configuration-panel.js";
import { ConfigurationTests } from "@explorer/features/seed-design/ui/components/configuration/configuration-tests.js";
import { ConfigurationUnitSwitcher } from "@explorer/features/seed-design/ui/components/configuration/configuration-unit-switcher.js";
import { EditHistory } from "@explorer/features/seed-design/ui/components/configuration/impact.js";
import { RepositorySeed } from "@explorer/features/seed-design/ui/components/configuration/repository-seed.js";
import { SeedDialog } from "@explorer/features/seed-design/ui/components/export/seed-dialog.js";
import { ApplicationTestOptions } from "@explorer/features/seed-design/ui/components/repository/application-test-options.js";
import { ClientTransportEditor, RepositoryOwnerEditor } from "@explorer/features/seed-design/ui/components/repository/repository-owner-editor.js";
import { RepositoryProject } from "@explorer/features/seed-design/ui/components/repository/repository-project.js";
import { RepositoryTests } from "@explorer/features/seed-design/ui/components/repository/repository-tests.js";
import { RepositoryWorkspaceControls } from "@explorer/features/seed-design/ui/components/repository/repository-workspace-controls.js";
import { OwnerConfiguration, StructureSidebar } from "@explorer/features/seed-design/ui/components/repository/structure-sidebar.js";
import { useSeedDesign } from "@explorer/features/seed-design/ui/hooks/application-state/use-seed-design.js";
import { usePolicyNavigation } from "@explorer/features/seed-design/ui/hooks/ui-state/use-policy-navigation.js";
import { useWorkspaceDraft } from "@explorer/features/seed-design/ui/hooks/use-workspace-draft.js";
import type { WorkspaceDraftPersistence } from "@explorer/features/seed-design/ui/hooks/workspace-draft.types.js";
import { describeSeedEdit } from "@explorer/features/seed-design/ui/model/seed-edit-presentation.js";
import { SeedDesignContext } from "@explorer/features/seed-design/ui/providers/application-state/seed-design-context.js";

import type { ArchitectureEdit } from "@explorer/shared/ui/architecture/model/architecture-edit.types.js";
import type { WorkspaceOwner } from "@explorer/shared/ui/architecture/model/workspace-owner.types.js";
import type { RenderRuleReference } from "@explorer/shared/ui/rule-reference.types.js";
import type { ArchitectureChangeComparison, ArchitecturePolicyModel, ArchitectureReferenceNode, RepositoryDesign, RepositoryModelConfig, RepositoryModelInspection, RepositoryModelReference, SeedProject } from "@monoatlas/analyzer/architecture";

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
interface SeedDesignFeatureProps { renderStart?: (content: ReactNode, project: ReactNode) => ReactNode; onOpenSeed?: (design: RepositoryDesign) => void; children: (workspace: SeedWorkspace) => ReactNode; renderRuleReference?: RenderRuleReference; }

function SeedDesignWorkspace({ children, renderRuleReference, onOpenSeed, persistence, projectControls }: SeedDesignFeatureProps & { persistence: WorkspaceDraftPersistence; projectControls: ReactNode }): ReactNode {
  const state = useSeedDesign();
  const store = useContext(SeedDesignContext);
  if (!store) throw new Error("Structure requires SeedDesignProvider.");
  const history = useStore(store, (value) => value.history);
  const document = useStore(store, (value) => value.document);
  const preview = useCallback((edit: SeedEdit) => projectSeedDesign(editSeedDesign(document, edit)), [document]);
  const repository = useStore(store, (value) => value.repository);
  const actions = useStore(store, (value) => value.repositoryActions);
  const inspectionWorkspaceId = repository.inspection.workspaceId ?? (repository.inspection.owner && "workspaceId" in repository.inspection.owner
    ? repository.inspection.owner.workspaceId : undefined);
  const explorer = useMemo(() => repositoryExplorerProject({ seedProject: repository.seedProject, clientEditable: repository.clientEditable,
    reference: repository.reference, applicationId: repository.inspection.applicationId, packageId: repository.inspection.packageId,
    workspaceId: inspectionWorkspaceId, workspaces: repository.config.workspaces }, state.project), [repository.seedProject, repository.clientEditable,
    repository.reference, repository.inspection.applicationId, repository.inspection.packageId, inspectionWorkspaceId, repository.config.workspaces, state.project]);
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
  const [repositoryScope, setRepositoryScope] = useState(false);
  const [seedRequest, setSeedRequest] = useState(0);
  const openSeedSettings = (): void => {
    setSeedRequest((revision) => revision + 1);
    setRepositoryScope(true);
  };
  const panelOwner = repositoryScope ? undefined : activeOwner;
  const panelPackage = panelOwner?.kind === "package" ? repository.config.packages[panelOwner.id] : undefined;
  const panelApplication = repository.reference.applications.find((app) => app.root === panelOwner?.root);
  const serverOptions = useMemo(() => {
    if (!panelApplication?.server) return undefined;
    const inspection = inspectRepositoryModelPath(repository.config, panelApplication.root);
    return inspection.options?.apiVersion === "monoatlas.server-architecture-options/v1"
      ? inspection.options : undefined;
  }, [repository.config, panelApplication]);
  const testOwner = !panelOwner ? "repository" : panelOwner.kind === "unmanaged" ? null
    : panelOwner.kind === "package" ? `package:${panelOwner.id}` as const
    : panelOwner.kind === "technical" ? `technical:${panelOwner.id}` as const : `application:${panelOwner.id}` as const;
  const tests = testOwner && <RepositoryTests key={testOwner} reference={repository.reference} config={repository.config} owner={testOwner} onEdit={actions.edit}>
    {panelApplication && (repository.clientEditable && !repository.config.system && repository.seedProject
      ? <ConfigurationTests {...state} />
      : <ApplicationTestOptions config={repository.config} applicationId={panelApplication.id} onEdit={actions.edit} />)}
  </RepositoryTests>;
  const selectPath = useCallback((path: string): void => {
    setSeedRequest(0);
    setRepositoryScope(false);
    actions.selectPath(path);
  }, [actions]);
  return <RepositoryWorkspaceControls owners={owners} activeOwnerRoot={panelOwner?.root} onSelectRepository={() => { setSeedRequest(0); setRepositoryScope(true); }} onSeedSettings={openSeedSettings} persistence={persistence} config={repository.config} reference={repository.reference} selectedPath={repository.selectedPath}
    text={repository.text} notice={repository.notice} error={error} onSelectPath={selectPath} onEdit={(update, path) => {
      const problem = actions.edit(update, path);
      if (!problem && path !== undefined) setRepositoryScope(false);
      return problem;
    }} onReplaceText={actions.replaceText} onImportText={actions.importText}>{({ scopeControl, saveStatus, repositoryActions, onLoadSystem }) => {
  const sidebar = <StructureSidebar>
    {panelOwner && repository.clientEditable && reference ? <Configuration key={repository.config.applications[panelOwner.id].workspaceId} {...state} {...navigation} renderRuleReference={renderRuleReference} policyModel={policyModel} featureName={state.activeFeatureName}
      preview={preview} repositoryWorkspace repositoryTests={tests} repositoryInvalid={Boolean(repository.error)} repositoryScopeControl={scopeControl} repositorySaveStatus={saveStatus}
      repositorySystem={repository.config.system} repositoryApplicationId={panelOwner.id}
      transportEditor={<ClientTransportEditor application={panelApplication} config={repository.config} onEdit={actions.edit} />}
      selectedFeaturePath={repository.inspection.unitId ? repository.selectedPath : undefined} onSelectFeaturePath={selectPath}
      previousProject={state.lastChange?.before.project}
      setFeatureName={(name) => state.renameFeature(state.activeFeatureName, name)} selectFeatureName={state.setActiveFeatureName}
      reference={reference} decisionRecord={reference.decisionRecord} /> :
      <OwnerConfiguration onSelect={selectPath} configurationTarget={navigation.configurationTarget} key={panelOwner?.root ?? `repository-${seedRequest}`} initialCategory={!panelOwner && seedRequest ? "seed" : "project"} owner={panelOwner} disabled={Boolean(error)} scopeControl={scopeControl} saveStatus={saveStatus}
        serverRuntime={panelApplication?.server ? { application: panelApplication, onEdit: actions.edit, config: repository.config, options: serverOptions } : undefined}
        packageSettings={panelPackage && panelOwner ? { value: panelPackage, onSave: (value) => actions.edit((config) => ({
          ...config, packages: { ...config.packages, [panelOwner.id]: value },
        })) } : undefined}
        hasChoices={Boolean(repository.inspection.options)}
        unitControl={panelApplication && panelApplication.units.length > 1 && repository.inspection.unitId &&
          <ConfigurationUnitSwitcher kind={panelApplication.profile.id === "node-server" ? "module" : "feature"} active={repository.inspection.unitId}
            names={panelApplication.units.map((unit) => unit.id)} onChange={(name) => {
              const unit = panelApplication.units.find((entry) => entry.id === name);
              if (unit) selectPath(unit.path);
            }} />}>
        {(section) => section === "tests" ? tests : panelOwner
          ? <RepositoryOwnerEditor key={panelOwner.kind === "node-server" ? panelOwner.root : repository.reference.fingerprint} section={section} config={repository.config} application={panelApplication} owner={panelOwner} inspection={repository.inspection} onSelect={selectPath} onEdit={actions.edit} />
          : section === "seed"
            ? <RepositorySeed activeClient={repository.clientEditable ? state.project : null} config={repository.config} seedProject={repository.seedProject} seedError={repository.seedError} activeApplicationId={repository.activeApplicationId} activeFeatureName={state.activeFeatureName} onLoadSystem={onLoadSystem} onEdit={actions.editClientSeed} />
            : <RepositoryProject config={repository.config} owners={owners} onSelect={selectPath} onEdit={actions.edit} />}
      </OwnerConfiguration>}
  </StructureSidebar>;
  return children({ ...explorer, contextId, workspaceOwners: owners, activeOwnerRoot: activeOwner?.root, selectedPath: repository.selectedPath, onSelectPath: selectPath, projectControls, repositoryActions,
    historyControl: <EditHistory key={navigation.configurationTarget?.revision} history={history} repository={repository} project={state.project} lastChange={state.lastChange}
      undo={store.getState().undo} renderRuleReference={renderRuleReference} />,
    repositoryInspection: repository.inspection, repositoryReference: repository.reference,
    repositoryConfig: repository.config, repositoryBaseline: repository.baseline, repositoryValid: !error,
    activeFeatureName: state.activeFeatureName, featureCount: repository.reference.applications.reduce((sum, app) => sum + app.units.length, 0),
    projectionError: error ?? repository.seedError, sidebar, policyModel, contractEdit, contractTransitions,
    policySelection: navigation.policySelection, onPolicySelectionChange: navigation.onPolicySelectionChange, onConfigureDecision: (decisionId, owner) => { setRepositoryScope(false); navigation.onConfigureDecision(decisionId, owner); },
    policyProjectionNotice: navigation.policyProjectionNotice, onDismissPolicyProjectionNotice: navigation.onDismissPolicyProjectionNotice,
    exportAction: <SeedDialog onSettings={openSeedSettings} selectedPath={repository.selectedPath} activeRoot={activeOwner?.root} onOpenSeed={onOpenSeed} project={repository.seedProject} disabled={Boolean(error)} /> });
  }}</RepositoryWorkspaceControls>;
}

function ProjectEditor({ id, storage, controls, refresh, ...props }: SeedDesignFeatureProps & {
  id: string;
  storage: ReturnType<typeof createBrowserWorkspaceDraftStorage>;
  controls: (flush: () => void) => ReactNode;
  refresh: () => void;
}): ReactElement {
  const { store, persistence, flush } = useWorkspaceDraft(storage, id, refresh, createSeedDesignStore);
  return <SeedDesignContext value={store}><SeedDesignWorkspace {...props} projectControls={controls(flush)} persistence={persistence} /></SeedDesignContext>;
}

export function SeedDesignFeature(props: SeedDesignFeatureProps): ReactElement {
  return <BrowserProjects renderStart={props.renderStart}>{(id, storage, controls, refresh) =>
    <ProjectEditor key={id} {...props} id={id} storage={storage} controls={controls} refresh={refresh} />}</BrowserProjects>;
}
