import { ChevronDownIcon, ChevronRightIcon, InfoCircledIcon, StackIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";
import { getArchitectureImportProjection, resolveArchitectureImportModel } from "@repoatlas/analyzer/architecture";
import { motion, useReducedMotion } from "motion/react";
import { useMemo, useState, type ReactElement } from "react";

import { EmptyState, SearchField } from "@web/shared/ui/fields.js";

import { useStructureReference } from "@web/features/structure/application/use-cases/use-structure-reference.js";
import { buildReferenceTree, filterReferenceTree } from "@web/features/structure/domain/reference-tree.js";
import { Configuration } from "@web/features/structure/ui/configuration-panel.js";
import { useTreeFeedback } from "@web/features/structure/ui/hooks/use-tree-feedback.js";
import { ImportProjectionBanner } from "@web/features/structure/ui/import-projection-banner.js";
import { NodeInspector } from "@web/features/structure/ui/node-inspector.js";
import { ReferenceRows } from "@web/features/structure/ui/reference-rows.js";
import { SeedDialog } from "@web/features/structure/ui/seed-dialog.js";
import { TREE_LAYOUT_TRANSITION } from "@web/features/structure/ui/tree-animation.js";
import { TreeGuide } from "@web/features/structure/ui/tree-guide.js";
import "@web/features/structure/ui/structure.css";

import type { ArchitectureImportProjection, ArchitectureReferenceNode, SeedProjectEntry } from "@repoatlas/analyzer/architecture";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

type TreeView = "project" | "reference";

function ProjectEntryInspector({ entry }: { entry: SeedProjectEntry }): ReactElement {
  return <div className="project-entry-inspector"><div className="node-identity"><div className="node-heading"><h3>{entry.path.split("/").at(-1)}</h3><span className="muted">{entry.contentKind} · {entry.kind}</span></div><code className="node-path">{entry.path}</code><p className="node-description">{entry.description}</p>{entry.templateId && <p className="field-hint">Template {entry.templateId}@{entry.templateVersion}</p>}</div>{entry.content !== undefined && <section className="inspector-content-preview"><h3>Full file content</h3><pre><code>{entry.content}</code></pre></section>}</div>;
}

export function StructureFeature({ renderWorkspace }: { renderWorkspace: (slots: WorkspaceSlots) => ReactElement }): ReactElement {
  const reducedMotion = useReducedMotion();
  const state = useStructureReference();
  const { featureNames, activeFeatureName, setActiveFeatureName, addFeature, removeFeature, renameFeature, options, valid, project, design, projectionError, selection, selectionNotice, clearSelectionNotice, rootPaths, updateDecision, updateExtension, updatePreset, toggleExcluded, toggleExample, setRootEnabled, reset } = state;
  const [search, setSearch] = useState("");
  const [treeView, setTreeView] = useState<TreeView>("project");
  const [inspectorTab, setInspectorTab] = useState("overview");
  const [selectedPath, setSelectedPath] = useState("src/features/orders");
  const [selectedOwner, setSelectedOwner] = useState("orders");
  const [importSource, setImportSource] = useState<{ path: string; scope: string } | null>(null);
  const [collapsed, setCollapsed] = useState(() => new Set<string>(["src/app", "src/shared"]));
  const projectTreeEntries = useMemo<ArchitectureReferenceNode[]>(() => project.entries.map((entry) => ({ ...entry, provenance: entry.provenance.map((origin) => ({ ...origin })) })), [project.entries]);
  const activeReference = project.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.path.endsWith(`/${activeFeatureName}`))) ?? project.references[0];
  const selectedEntry = project.entries.find((entry) => entry.path === selectedPath && entry.owner === selectedOwner);
  const selectedReference = project.references.find((item) => item.nodes.some((node) => node.role === "feature" && node.path.endsWith(`/${selectedOwner}`))) ?? activeReference;
  const referenceNode: ArchitectureReferenceNode | undefined = selectedReference?.nodes.find((node) => node.path === selectedPath);
  const selected = selectedEntry ?? referenceNode ?? project.entries.find((node) => node.owner === activeFeatureName && node.kind === "directory") ?? project.entries[0];
  const treeSource = useMemo(() => treeView === "project" ? projectTreeEntries : activeReference?.nodes ?? [], [treeView, projectTreeEntries, activeReference]);
  const importModel = useMemo(() => resolveArchitectureImportModel({ references: project.references, nodes: treeSource }), [project.references, treeSource]);
  const [previousImportModel, setPreviousImportModel] = useState(importModel);
  if (importModel !== previousImportModel) {
    setPreviousImportModel(importModel);
    if (importSource && !importModel.sources.includes(importSource.path)) setImportSource(null);
  }
  const importSources = useMemo(() => new Set(importModel.sources), [importModel]);
  const importScope = `${treeView}:${activeFeatureName}`;
  const activeImportSource = importSource?.scope === importScope && importModel.sources.includes(importSource.path) ? importSource.path : null;
  const importProjection = useMemo<ArchitectureImportProjection | null>(() => activeImportSource
    ? getArchitectureImportProjection(importModel, activeImportSource)
    : null, [activeImportSource, importModel]);
  const clearImportSourceBeforeScopeChange = <Args extends unknown[],>(action: (...args: Args) => void): ((...args: Args) => void) => (...args) => {
    setImportSource(null);
    action(...args);
  };
  const feedback = useTreeFeedback(treeSource, treeView === "project" ? "project" : `reference:${activeFeatureName}`, collapsed, search);
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(feedback.entries), search), [feedback.entries, search]);
  const toggle = (path: string): void => setCollapsed((previous) => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  const select = (path: string, owner: string): void => { setSelectedPath(path); setSelectedOwner(owner); };
  const renderInspector = (): ReactElement => {
    if (selectedEntry && (selectedEntry.technical || !referenceNode)) return <ProjectEntryInspector entry={selectedEntry} />;
    if (referenceNode && selectedReference) return <NodeInspector node={referenceNode} reference={selectedReference} featureName={activeFeatureName} activeTab={inspectorTab} onTabChange={setInspectorTab} decisionRecord={selectedReference.decisionRecord} policyBindings={selectedReference.policyBindings} flows={selectedReference.flows} />;
    return <EmptyState title="No structure available">The selected design has no entries.</EmptyState>;
  };
  return renderWorkspace({
    sidebar: activeReference ? <Configuration featureNames={featureNames} featureName={activeFeatureName} setFeatureName={clearImportSourceBeforeScopeChange((value) => renameFeature(activeFeatureName, value))} selectFeatureName={clearImportSourceBeforeScopeChange(setActiveFeatureName)} addFeature={clearImportSourceBeforeScopeChange(addFeature)} removeFeature={clearImportSourceBeforeScopeChange(removeFeature)} options={options} reference={activeReference} rootPaths={rootPaths} selection={selection} selectionNotice={selectionNotice} clearSelectionNotice={clearSelectionNotice} toggleExcluded={toggleExcluded} toggleExample={toggleExample} setRootEnabled={setRootEnabled} decisionRecord={activeReference.decisionRecord} valid={valid} updateDecision={updateDecision} updateExtension={updateExtension} updatePreset={updatePreset} reset={reset} /> : <EmptyState title="No architecture">Configure a feature to begin.</EmptyState>,
    toolbar: <><div className="toolbar-title"><StackIcon /><span>Explorer</span><span className="toolbar-separator">/</span><span className="muted">{treeView === "project" ? "Your project" : "Reference overlay"}</span></div><SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={search} onChange={setSearch} /></>,
    inspector: renderInspector(),
    footer: <><span><span className="local-indicator" />Seed projection</span><span>{project.entries.filter((node) => node.kind === "directory").length} folders <span className="footer-dot">·</span> {project.entries.filter((node) => node.kind === "file").length} files <span className="footer-dot">·</span> {design.featureNames.length} features</span></>,
    children: <>
      <div className="explorer-heading"><div><span className="section-label">{treeView === "project" ? "PROJECT FILES" : "AVAILABLE REFERENCE"}</span><span className="entry-count">{treeSource.length}</span></div><div className="explorer-actions">
        <div className="tree-view-switch" role="group" aria-label="Structure view"><button type="button" aria-pressed={treeView === "project"} onClick={() => { setImportSource(null); setTreeView("project"); }}>Your project</button><button type="button" aria-pressed={treeView === "reference"} onClick={() => { setImportSource(null); setTreeView("reference"); }}>Reference overlay</button></div>
        {treeView === "project" && <SeedDialog design={design} project={project} disabled={!valid || Boolean(projectionError)} />}
        <TreeGuide /><Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={() => setCollapsed(new Set())}><ChevronDownIcon /></IconButton></Tooltip><Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => setCollapsed(new Set(treeSource.map((node) => node.path)))}><ChevronRightIcon /></IconButton></Tooltip></div></div>
      {projectionError && <p className="projection-error" role="alert">Seed design needs attention: {projectionError} The tree shows the last valid projection; export stays disabled until you correct this selection.</p>}
      {importProjection && <ImportProjectionBanner projection={importProjection} onClear={() => setImportSource(null)} />}
      <ReferenceRows nodes={tree} collapsed={collapsed} toggle={toggle} selected={selected?.path ?? ""} select={(path, owner) => select(path, owner)} searching={Boolean(search.trim())} defaultOwner={treeView === "reference" ? activeFeatureName : "repository"} feedback={feedback} importProjection={importProjection} importSourcePath={activeImportSource} importSources={importSources} toggleImportSource={(path) => setImportSource((current) => current?.path === path && current.scope === importScope ? null : { path, scope: importScope })} />
      {!tree.length && <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>}
      <motion.div layout={reducedMotion ? false : "position"} transition={TREE_LAYOUT_TRANSITION} className="explorer-footnote"><InfoCircledIcon /><span>{treeView === "project" ? "Every row shown here is included in the current seed design." : "Reference overlay shows available structure for the selected feature."}</span></motion.div>
    </>,
  });
}
