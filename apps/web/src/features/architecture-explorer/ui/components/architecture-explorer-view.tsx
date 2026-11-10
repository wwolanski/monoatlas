import { ChevronDownIcon, ChevronRightIcon, InfoCircledIcon, StackIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";
import { getArchitectureImportProjection, getArchitecturePolicyProjection, resolveArchitecturePolicyModel, resolveArchitectureImportModel } from "@repoatlas/analyzer/architecture";
import { motion, useReducedMotion } from "motion/react";
import { useMemo } from "react";
import { type ReactElement } from "react";


import { EmptyState, SearchField } from "@web/shared/ui/components/fields.js";

import type { ArchitectureExplorerProps } from "@web/features/architecture-explorer/ui/components/architecture-explorer-view.types.js";
import { NodeInspector } from "@web/features/architecture-explorer/ui/components/inspector/node-inspector.js";
import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ImportProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/import-projection-banner.js";
import { InspectionHeading } from "@web/features/architecture-explorer/ui/components/tree/inspection-heading.js";
import { PolicyProjectionBanner } from "@web/features/architecture-explorer/ui/components/tree/policy-projection-banner.js";
import { ReferenceRows } from "@web/features/architecture-explorer/ui/components/tree/reference-rows.js";
import { TreeGuide } from "@web/features/architecture-explorer/ui/components/tree/tree-guide.js";
import { useExplorerState } from "@web/features/architecture-explorer/ui/hooks/ui-state/use-explorer-state.js";
import { useTreeFeedback } from "@web/features/architecture-explorer/ui/hooks/use-tree-feedback.js";
import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import { TREE_LAYOUT_TRANSITION } from "@web/features/architecture-explorer/ui/model/tree-animation.js";
import {
  selectActiveReference,
  selectArchitectureExplorerSelection,
  selectArchitectureImportSource,
  selectProjectTreeEntries,
  selectTreeSource,
} from "@web/features/architecture-explorer/ui/state/selectors/selectors.js";

import type { SeedProjectEntry } from "@repoatlas/analyzer/architecture";

function ProjectEntryInspector({ entry }: { entry: SeedProjectEntry }): ReactElement {
  return <div className={cx("project-entry-inspector")}><div className={cx("node-identity")}><div className={cx("node-heading")}><h3>{entry.path.split("/").at(-1)}</h3><span className={cx("muted")}>{entry.contentKind} · {entry.kind}</span></div><code className={cx("node-path")} data-testid="node-path">{entry.path}</code><p className={cx("node-description")}>{entry.description}</p>{entry.templateId && <p className={cx("field-hint")}>Template {entry.templateId}@{entry.templateVersion}</p>}</div>{entry.content !== undefined && <section className={cx("inspector-content-preview")} data-testid="seed-content-preview"><h3>Full file content</h3><pre><code>{entry.content}</code></pre></section>}</div>;
}


export function ArchitectureExplorerView({ project, contractNodes, contextId, onSelectPath, repositoryInspector, activeFeatureName, projectionError, sidebar, exportAction, contractChangesAction, featureCount, renderRuleReference, renderWorkspace, policySelection = null, onPolicySelectionChange, onConfigureDecision, policyProjectionNotice, onDismissPolicyProjectionNotice }: ArchitectureExplorerProps): ReactElement {
  const reducedMotion = useReducedMotion();
  const { state, actions } = useExplorerState();
  const projectTreeEntries = useMemo(() => selectProjectTreeEntries(project), [project]);
  const activeReference = selectActiveReference(project, activeFeatureName);
  const treeSource = useMemo(() => state.treeView === "reference" && contractNodes ? contractNodes : selectTreeSource(state.treeView, projectTreeEntries, activeReference), [state.treeView, projectTreeEntries, activeReference, contractNodes]);
  const context = contextId ? `${contextId}:${activeFeatureName}` : activeFeatureName;
  const importModel = useMemo(() => resolveArchitectureImportModel({ references: project.references, nodes: treeSource.filter((node) => !("technical" in node && node.technical === true)) }), [project, treeSource]);
  const importScope = `${state.treeView}:${context}`;
  const activeImportSource = selectArchitectureImportSource(state, importScope, importModel);
  const importProjection = useMemo(() => !policySelection && activeImportSource ? getArchitectureImportProjection(importModel, activeImportSource) : null, [activeImportSource, importModel, policySelection]);
  const policyModel = useMemo(() => resolveArchitecturePolicyModel({ references: project.references, nodes: treeSource.filter((node) => !("technical" in node && node.technical === true)) }), [project, treeSource]);
  const requestedPolicyProjection = useMemo(() => policySelection ? getArchitecturePolicyProjection(policyModel, policySelection) : null, [policyModel, policySelection]);
  const ownerAvailable = !policySelection || policySelection.owner === "repository" || policySelection.owner === activeFeatureName;
  const policyProjection = ownerAvailable && requestedPolicyProjection?.status === "ready" ? requestedPolicyProjection : null;
  const toggleImportSource = (path: string): void => { onPolicySelectionChange?.(null); actions.toggleImportSource(path); };
  const showEffect = (effectId: string, owner: string): void => { actions.clearImportSource(); onPolicySelectionChange?.({ effectId, owner }); };
  const feedbackScope = state.treeView === "project" ? "project" : `reference:${context}`;
  const feedback = useTreeFeedback(treeSource, feedbackScope, state.collapsed, state.search);
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(feedback.entries), state.search), [feedback.entries, state.search]);
  const selection = selectArchitectureExplorerSelection(state, project, activeFeatureName, activeReference);
  const { selectedEntry, selectedReference, referenceNode, selected } = selection;
  const select = (path: string, owner: string): void => { actions.selectNode(path, owner); onSelectPath?.(path); };
  const renderInspector = (): ReactElement => {
    if (selectedEntry && (selectedEntry.technical || !referenceNode)) return <>{repositoryInspector}<ProjectEntryInspector entry={selectedEntry} /></>;
    if (referenceNode && selectedReference) return <NodeInspector key={`${referenceNode.owner}:${referenceNode.path}`} node={referenceNode} reference={selectedReference} featureName={activeFeatureName} activeTab={state.inspectorTab} onTabChange={actions.setInspectorTab} renderRuleReference={renderRuleReference} decisionRecord={selectedReference.decisionRecord} policyBindings={selectedReference.policyBindings} flows={selectedReference.flows} policyModel={policyModel} onShowEffect={showEffect} onConfigureDecision={onConfigureDecision} />;
    return repositoryInspector ? <>{repositoryInspector}</> : <EmptyState title="No structure available">The selected design has no entries.</EmptyState>;
  };
  const toolbar = <div className={cx("explorerToolbar")}>
    <div className={cx("toolbar-title")}><StackIcon /><span>Explorer</span><span className={cx("toolbar-separator")}>/</span><span className={cx("muted")}>{state.treeView === "project" ? "Seed output" : "Architecture contract"}</span></div>
    {policyProjection && <InspectionHeading label={policyProjection.effects.map((effect) => effect.label).join(", ")} owner={policyProjection.subject.owner} onClear={() => onPolicySelectionChange?.(null)} />}
    {importProjection && <InspectionHeading imports label={`Imports from ${importProjection.sourcePath}`} onClear={actions.clearImportSource} />}
    <SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={state.search} onChange={actions.setSearch} />
  </div>;
  const footer = <><span><span className={cx("local-indicator")} />Seed projection</span><span>{project.entries.filter((node) => node.kind === "directory").length} folders <span className={cx("footer-dot")}>·</span> {project.entries.filter((node) => node.kind === "file").length} files <span className={cx("footer-dot")}>·</span> {featureCount} business units</span></>;
  return renderWorkspace({
    sidebar,
    toolbar,
    inspector: renderInspector(),
    footer,
    children: <div className={cx("explorer-content")}>
      <div className={cx("explorer-controls")} data-testid="explorer-controls" role="region" aria-label="Explorer controls">
      <div className={cx("explorer-heading")}><div><span className={cx("section-label")}>{state.treeView === "project" ? "SEED OUTPUT" : "ARCHITECTURE CONTRACT"}</span><span className={cx("entry-count")}>{treeSource.length}</span></div></div>
      <div className={cx("explorer-actions")} data-testid="explorer-actions">
        <div className={cx("tree-view-switch")} role="group" aria-label="Structure view"><button type="button" aria-pressed={state.treeView === "project"} onClick={() => actions.setTreeView("project")}>Seed output</button><button type="button" aria-pressed={state.treeView === "reference"} onClick={() => actions.setTreeView("reference")}>Architecture contract</button></div>
        {contractChangesAction}{state.treeView === "project" ? exportAction : null}
        <TreeGuide /><Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={actions.expandAll}><ChevronDownIcon /></IconButton></Tooltip><Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => actions.collapseAll(treeSource.map((node) => node.path))}><ChevronRightIcon /></IconButton></Tooltip></div>
      {policyProjection && <PolicyProjectionBanner projection={policyProjection} />}
      {importProjection && <ImportProjectionBanner projection={importProjection} />}
      </div>
      {projectionError && <p className={cx("projection-error")} data-testid="projection-error" role="alert">Seed design needs attention: {projectionError} The tree shows the last valid projection; export stays disabled until you correct this selection.</p>}
      {policyProjectionNotice && <p className={cx("projection-notice")} role="status">{policyProjectionNotice} <button type="button" onClick={onDismissPolicyProjectionNotice}>Dismiss</button></p>}
      {policySelection && !policyProjection && <p className={cx("projection-notice")} role="status">Policy projection closed: {ownerAvailable ? "its subject is no longer available." : "the active feature changed."} <button type="button" onClick={() => onPolicySelectionChange?.(null)}>Dismiss</button></p>}
      <ReferenceRows nodes={tree} collapsed={state.collapsed} toggle={actions.toggleCollapsed} expandChildren={actions.expandChildren} selected={selected?.path ?? state.selectedPath ?? ""} select={select} searching={Boolean(state.search.trim())} defaultOwner={state.treeView === "reference" ? activeFeatureName : "repository"} feedback={feedback} importProjection={importProjection} importSourcePath={importProjection ? activeImportSource : null} importSources={new Set(importModel.sources)} toggleImportSource={toggleImportSource} policyProjection={policyProjection} />
      {!tree.length && <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>}
      <motion.div layout={reducedMotion ? false : "position"} transition={TREE_LAYOUT_TRANSITION} className={cx("explorer-footnote")}><InfoCircledIcon /><span>{state.treeView === "project" ? "This is the exact file list included in the current seed export." : "The architecture contract describes responsibility boundaries and required base files. Empty optional organization directories do not need to exist in a repository; starter files and examples are optional seed content."}</span></motion.div>
    </div>,
  });
}
