import { IconButton, Tooltip } from "@radix-ui/themes";
import { getArchitectureImportProjection, getArchitecturePolicyProjection, resolveArchitecturePolicyModel, resolveArchitectureImportModel } from "@repoatlas/analyzer/architecture";
import { ChevronsDownUp, ChevronsUpDown, FolderTree } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, type ReactElement, type ReactNode } from "react";

import { fileIconKind } from "@web/shared/ui/architecture/model/file-icon-registry.js";
import { declaredFolderIconKinds } from "@web/shared/ui/architecture/model/folder-icon-registry.js";
import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { StructureIcon } from "@web/shared/ui/components/architecture/structure-icon.js";
import { EmptyState, SearchField } from "@web/shared/ui/components/fields.js";
import { WorkspaceHeading } from "@web/shared/ui/components/view-heading.js";

import type { ArchitectureExplorerProps } from "@web/features/architecture-explorer/ui/components/architecture-explorer-view.types.js";
import { NodeInspector } from "@web/features/architecture-explorer/ui/components/inspector/node-inspector.js";
import { RepositoryPathInspector } from "@web/features/architecture-explorer/ui/components/inspector/repository-path-inspector.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ImportProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/import-projection-banner.js";
import { InspectionHeading } from "@web/features/architecture-explorer/ui/components/tree/inspection-heading.js";
import { PolicyProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/policy-projection-banner.js";
import { ReferenceRows } from "@web/features/architecture-explorer/ui/components/tree/reference-rows.js";
import { StructureIconPicker } from "@web/features/architecture-explorer/ui/components/tree/structure-icon-picker.js";
import { TreeGuide } from "@web/features/architecture-explorer/ui/components/tree/tree-guide.js";
import { useExplorerState } from "@web/features/architecture-explorer/ui/hooks/ui-state/use-explorer-state.js";
import { useStructureIconOverrides } from "@web/features/architecture-explorer/ui/hooks/use-structure-icon-overrides.js";
import { useTreeFeedback } from "@web/features/architecture-explorer/ui/hooks/use-tree-feedback.js";
import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import {
  selectActiveReference,
  selectArchitectureExplorerSelection,
  selectArchitectureImportSource,
  selectProjectTreeEntries,
  selectTreeSource,
} from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";

import type { SeedProjectEntry } from "@repoatlas/analyzer/architecture";

function ProjectEntryInspector({ entry, icon }: { entry: SeedProjectEntry; icon?: ReactNode }): ReactElement {
  return <div className={cx("project-entry-inspector")}><div className={cx("node-identity")}><div className={cx("node-heading")}>{icon && <span className={cx("node-avatar", "role-gray")}>{icon}</span>}<div><h3>{entry.path.split("/").at(-1)}</h3><span className={cx("muted")}>{entry.contentKind} · {entry.kind}</span></div></div><code className={cx("node-path")} data-testid="node-path">{entry.path}</code><p className={cx("node-description")}>{entry.description}</p>{entry.templateId && <p className={cx("field-hint")}>Template {entry.templateId}@{entry.templateVersion}</p>}</div>{entry.content !== undefined && <section className={cx("inspector-content-preview")} data-testid="seed-content-preview"><h3>Full file content</h3><pre><code>{entry.content}</code></pre></section>}</div>;
}


export function ArchitectureExplorerView({ project, contractNodes, contextId, workspaceOwners, activeOwnerRoot, selectedPath, onSelectPath, repositoryValid, repositoryConfig, repositoryInspection, repositoryReference, activeFeatureName, projectionError, sidebar, exportAction, contractChangesAction, featureCount, renderRuleReference, renderWorkspace, policySelection = null, onPolicySelectionChange, onConfigureDecision, policyProjectionNotice, onDismissPolicyProjectionNotice }: ArchitectureExplorerProps): ReactElement {
  const { state, actions } = useExplorerState();
  const { overrides, setOverride } = useStructureIconOverrides();
  const declaredIconKinds = useMemo(() => declaredFolderIconKinds(repositoryReference), [repositoryReference]);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selectedPath || selectedPath === ".") return;
    const frame = requestAnimationFrame(() => {
      const row = content.current?.querySelector<HTMLElement>(`[data-tree-path="${CSS.escape(selectedPath)}"]`);
      const scrollArea = content.current?.parentElement;
      if (!row || !scrollArea) return;
      const bounds = row.getBoundingClientRect();
      const area = scrollArea.getBoundingClientRect();
      const toolbarHeight = content.current?.firstElementChild?.getBoundingClientRect().height ?? 0;
      if (bounds.top < area.top + toolbarHeight) scrollArea.scrollTop += bounds.top - area.top - toolbarHeight;
      else if (bounds.bottom > area.bottom) scrollArea.scrollTop += bounds.bottom - area.bottom;
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedPath]);


  const ownerGroups = useMemo(() => {
    const groups = new Map<string, string>();
    for (const owner of workspaceOwners?.values() ?? []) {
      const parent = owner.root.split("/").slice(0, -1).join("/");
      if (!parent || workspaceOwners?.has(parent)) continue;
      const label = owner.kind === "package" ? "Packages" : owner.kind === "react-client" || owner.kind === "node-server" ? "Applications" : "Workspaces";
      const siblingGroup = groups.get(parent);
      groups.set(parent, siblingGroup && siblingGroup !== label ? "Workspaces" : label);
    }
    return groups;
  }, [workspaceOwners]);
  const projectTreeEntries = useMemo(() => selectProjectTreeEntries(project), [project]);
  const activeReference = selectActiveReference(project, activeFeatureName);
  const treeSource = useMemo(() => state.treeView === "reference" && contractNodes ? contractNodes : selectTreeSource(state.treeView, projectTreeEntries, activeReference), [state.treeView, projectTreeEntries, activeReference, contractNodes]);
  const context = contextId ? `${contextId}:${activeFeatureName}` : activeFeatureName;
  const importModel = useMemo(() => resolveArchitectureImportModel({ references: project.references, nodes: treeSource.filter((node) => !("technical" in node && node.technical === true)) }), [project, treeSource]);
  const importScope = `${state.treeView}:${context}`;
  const activeImportSource = selectArchitectureImportSource(state, importScope, importModel);
  const importSources = useMemo(() => new Set(importModel.sources), [importModel]);
  const importProjection = useMemo(() => !policySelection && activeImportSource ? getArchitectureImportProjection(importModel, activeImportSource) : null, [activeImportSource, importModel, policySelection]);
  const toggleImportSource = useCallback((path: string): void => {
    onPolicySelectionChange?.(null);
    actions.toggleImportSource(path);
  }, [actions, onPolicySelectionChange]);
  const showEffect = useCallback((effectId: string, owner: string): void => {
    actions.clearImportSource();
    onPolicySelectionChange?.({ effectId, owner });
  }, [actions, onPolicySelectionChange]);
  const feedbackScope = state.treeView === "project" ? `project:${contextId ?? ""}` : `reference:${context}`;
  const feedback = useTreeFeedback(treeSource, feedbackScope, state.collapsed, state.search);
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(feedback.entries), state.search), [feedback.entries, state.search]);
  const selection = selectArchitectureExplorerSelection({ ...state, selectedPath: selectedPath ?? state.selectedPath }, project, activeFeatureName, activeReference, treeSource);
  const { selectedEntry, selectedReference, referenceNode, selected } = selection;
  const selectedIconTarget = selected
    ? structureIconTarget(selected, workspaceOwners?.get(selected.path)?.kind, declaredIconKinds.get(selected.path))
    : undefined;
  const selectedIcon = selectedIconTarget
    ? <StructureIcon kind={selectedIconTarget.kind} name={structureIconName(selectedIconTarget, overrides)} size={19} />
    : undefined;
  const fileTypes = useMemo(() => treeSource.flatMap((node) =>
    node.kind === "file" ? [fileIconKind(node.path)] : []), [treeSource]);
  const useRepositoryInspector = Boolean(repositoryInspection && repositoryConfig && (selectedPath === "." || (contractNodes && state.treeView === "reference") ||
    selectedEntry?.technical || !referenceNode || repositoryInspection.path !== referenceNode.path));
  const needsPolicyModel = Boolean(policySelection || (!useRepositoryInspector && referenceNode && selectedReference));
  const policyModel = useMemo(() => needsPolicyModel
    ? resolveArchitecturePolicyModel({ references: project.references, nodes: treeSource.filter((node) => !("technical" in node && node.technical === true)) })
    : undefined, [needsPolicyModel, project, treeSource]);
  const requestedPolicyProjection = useMemo(() => policySelection && policyModel ? getArchitecturePolicyProjection(policyModel, policySelection) : null, [policyModel, policySelection]);
  const ownerAvailable = !policySelection || policySelection.owner === "repository" || policySelection.owner === activeFeatureName;
  const policyProjection = ownerAvailable && requestedPolicyProjection?.status === "ready" ? requestedPolicyProjection : null;
  const select = useCallback((path: string, owner: string): void => {
    actions.selectNode(path, owner);
    onSelectPath?.(path);
  }, [actions, onSelectPath]);
  const selectView = (view: "project" | "reference"): void => {
    if (view === state.treeView) return;
    actions.setTreeView(view);
    const path = selectedPath ?? state.selectedPath;
    const entries = view === "reference" && contractNodes ? contractNodes : selectTreeSource(view, projectTreeEntries, activeReference);
    if (!entries.length || path === "." || entries.some((entry) => entry.path === path)) return;
    const parent = entries.filter((entry) => path.startsWith(entry.path + "/")).sort((a, b) => b.path.length - a.path.length)[0];
    const fallback = parent ?? entries.find((entry) => entry.path === activeOwnerRoot) ?? entries.find((entry) => entry.role === "feature" && entry.owner === activeFeatureName);
    if (fallback) select(fallback.path, fallback.owner ?? "repository");
    else if (onSelectPath) onSelectPath(".");
  };
  const renderInspector = (): ReactElement => {
    if (useRepositoryInspector && repositoryInspection && repositoryConfig) return <RepositoryPathInspector key={repositoryInspection.path} config={repositoryConfig} reference={repositoryReference} selection={repositoryInspection} icon={selected?.path === repositoryInspection.path ? selectedIcon : undefined}
      entry={state.treeView === "project" ? selectedEntry : undefined} activeTab={state.inspectorTab} onTabChange={actions.setInspectorTab}
      onSelect={(path) => select(path, "repository")} renderRuleReference={renderRuleReference} />;
    if (selectedEntry && (selectedEntry.technical || !referenceNode)) return <ProjectEntryInspector entry={selectedEntry} icon={selectedIcon} />;
    if (referenceNode && selectedReference && policyModel) return <NodeInspector key={`${referenceNode.owner}:${referenceNode.path}`} node={referenceNode} icon={selectedIcon} repositoryConfig={repositoryConfig} repositoryInspection={repositoryInspection} reference={selectedReference} featureName={activeFeatureName} activeTab={state.inspectorTab} onTabChange={actions.setInspectorTab} renderRuleReference={renderRuleReference} decisionRecord={selectedReference.decisionRecord} policyBindings={selectedReference.policyBindings} flows={selectedReference.flows} policyModel={policyModel} onShowEffect={showEffect} onConfigureDecision={onConfigureDecision} />;
    return <EmptyState title="No structure available">The selected design has no entries.</EmptyState>;
  };
  const toolbar = <div className={cx("explorerToolbar")}>
    <WorkspaceHeading compact title="Repository structure" icon={<FolderTree />} tone="iris" />
    <SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={state.search} onChange={actions.setSearch} />
  </div>;
  const seedUnavailable = Boolean(projectionError && repositoryValid && !project.entries.length);
  const showingUnavailableSeed = seedUnavailable && state.treeView === "project";
  const paths = new Set(treeSource.map(({ path }) => path));
  const unitCount = repositoryReference
    ? repositoryReference.applications.reduce((sum, app) => sum + app.units.filter((unit) => paths.has(unit.path)).length, 0)
    : featureCount;
  const footer = <><span><span className={cx("local-indicator")} />{state.treeView === "project" ? (showingUnavailableSeed ? "Seed unavailable" : "Seed projection") : "Architecture contract"}</span>
    {!showingUnavailableSeed && <span>{treeSource.filter((node) => node.kind === "directory").length} folders <span className={cx("footer-dot")}>·</span> {treeSource.filter((node) => node.kind === "file").length} files
      {unitCount > 0 && <> <span className={cx("footer-dot")}>·</span> {unitCount} business {unitCount === 1 ? "unit" : "units"}</>}</span>}</>;
  return renderWorkspace({
    sidebar,
    toolbar,
    inspector: renderInspector(),
    footer,
    children: <div ref={content} className={cx("explorer-content")} data-tree-view={state.treeView}>
      <div className={cx("explorer-controls")} data-testid="explorer-controls" role="region" aria-label="Explorer controls">
        <div className={cx("explorer-actions")} data-testid="explorer-actions">
          <div className={cx("view-tools")}>
            <div className={cx("tree-view-switch")} role="group" aria-label="Structure view">
              <button type="button" aria-pressed={state.treeView === "project"} onClick={() => selectView("project")}>Seed output</button>
              <button type="button" aria-pressed={state.treeView === "reference"} onClick={() => selectView("reference")}>Architecture contract</button>
            </div>
            <div className={cx("tree-tools")} role="group" aria-label="Tree tools">
              <Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={actions.expandAll}><ChevronsUpDown size={15} /></IconButton></Tooltip>
              <Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => actions.collapseAll(treeSource.map((node) => node.path))}><ChevronsDownUp size={15} /></IconButton></Tooltip>
              <StructureIconPicker selectedTarget={selectedIconTarget} fileTypes={fileTypes} overrides={overrides} onChange={setOverride} />
              <TreeGuide />
            </div>
          </div>
          {(policyProjection || importProjection) && <div className={cx("inspection-band")}>
            {policyProjection && <InspectionHeading label={policyProjection.effects.map((effect) => effect.label).join(", ")} owner={policyProjection.subject.owner} onClear={() => onPolicySelectionChange?.(null)} />}
            {importProjection && <InspectionHeading imports label={`Imports from ${importProjection.sourcePath}`} onClear={actions.clearImportSource} />}
            {policyProjection && <PolicyProjectionBanner projection={policyProjection} />}
            {importProjection && <ImportProjectionBanner projection={importProjection} />}
          </div>}
          <div className={cx("design-actions")}>{contractChangesAction}{state.treeView === "project" ? exportAction : null}</div>
        </div>
      </div>
      {showingUnavailableSeed && <div className={cx("seed-unavailable")} data-testid="projection-error" role="status">
        <h3>Seed output unavailable</h3><p>{projectionError}</p>
        <button type="button" onClick={() => selectView("reference")}>Inspect architecture contract</button>
      </div>}
      {projectionError && !seedUnavailable && <p className={cx("projection-error")} data-testid="projection-error" role="alert">{projectionError} {project.entries.length && state.treeView === "project" ? "Showing the last valid seed." : ""}</p>}
      {policyProjectionNotice && <p className={cx("projection-notice")} role="status">{policyProjectionNotice} <button type="button" onClick={onDismissPolicyProjectionNotice}>Dismiss</button></p>}
      {policySelection && !policyProjection && <p className={cx("projection-notice")} role="status">Policy projection closed: {ownerAvailable ? "its subject is no longer available." : "the active feature changed."} <button type="button" onClick={() => onPolicySelectionChange?.(null)}>Dismiss</button></p>}
      <ReferenceRows nodes={tree} declaredIconKinds={declaredIconKinds} iconOverrides={overrides} ownersByRoot={workspaceOwners} ownerGroups={ownerGroups} activeOwnerRoot={state.search.trim() || policyProjection || importProjection ? undefined : activeOwnerRoot} collapsed={state.collapsed} toggle={actions.toggleCollapsed} expandChildren={actions.expandChildren} selected={selected?.path ?? state.selectedPath ?? ""} select={select} searching={Boolean(state.search.trim())} defaultOwner={state.treeView === "reference" ? activeFeatureName : "repository"} feedback={feedback} importProjection={importProjection} importSourcePath={importProjection ? activeImportSource : null} importSources={importSources} toggleImportSource={toggleImportSource} policyProjection={policyProjection} />
      {!tree.length && !showingUnavailableSeed && (state.search.trim()
        ? <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>
        : !projectionError && <EmptyState title="No declared paths">Select a workspace to inspect its structure.</EmptyState>)}

    </div>,
  });
}
