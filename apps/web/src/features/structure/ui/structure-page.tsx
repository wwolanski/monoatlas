import { ChevronDownIcon, ChevronRightIcon, InfoCircledIcon, StackIcon } from "@radix-ui/react-icons";
import { IconButton, Tooltip } from "@radix-ui/themes";
import { useMemo, useState, type ReactElement } from "react";

import { EmptyState, SearchField } from "@web/shared/ui/fields.js";

import { useStructureReference } from "@web/features/structure/application/use-cases/use-structure-reference.js";
import { buildReferenceTree, filterReferenceTree } from "@web/features/structure/domain/reference-tree.js";
import { Configuration } from "@web/features/structure/ui/configuration-panel.js";
import { NodeInspector } from "@web/features/structure/ui/node-inspector.js";
import { ReferenceRows } from "@web/features/structure/ui/reference-rows.js";
import { TreeGuide } from "@web/features/structure/ui/tree-guide.js";
import "@web/features/structure/ui/structure.css";

import type { ArchitectureReferenceNode } from "@repoatlas/analyzer/architecture";
import type { WorkspaceSlots } from "@web/shared/ui/workspace-slots.types.js";

export function StructureFeature({ renderWorkspace }: { renderWorkspace: (slots: WorkspaceSlots) => ReactElement }): ReactElement {
  const { featureName, setFeatureName, options, valid, reference, updateDecision, updateExtension, updatePreset, reset } = useStructureReference();
  const [search, setSearch] = useState("");
  const [selectedPath, setSelectedPath] = useState("src/features/orders");
  const [collapsed, setCollapsed] = useState(() => new Set(["src/app", "src/shared"]));
  const tree = useMemo(() => filterReferenceTree(buildReferenceTree(reference.nodes), search), [reference.nodes, search]);
  const selected: ArchitectureReferenceNode | undefined = reference.nodes.find((node) => node.path === selectedPath) ?? reference.nodes.find((node) => node.role === "feature");
  const toggle = (path: string): void => setCollapsed((previous) => { const next = new Set(previous); if (next.has(path)) next.delete(path); else next.add(path); return next; });
  return renderWorkspace({
    sidebar: <Configuration featureName={featureName} setFeatureName={setFeatureName} options={options} reference={reference} moduleRecord={reference.moduleRecord} decisionRecord={reference.decisionRecord} valid={valid} updateDecision={updateDecision} updateExtension={updateExtension} updatePreset={updatePreset} reset={reset} />,
    toolbar: <><div className="toolbar-title"><StackIcon /><span>Explorer</span><span className="toolbar-separator">/</span><span className="muted">Reference</span></div><SearchField label="Search structure" placeholder="Find a file, folder or rule…" value={search} onChange={setSearch} /></>,
    inspector: selected ? <NodeInspector node={selected} reference={reference} featureName={featureName} decisionRecord={reference.decisionRecord} policyBindings={reference.policyBindings} flows={reference.flows} /> : <EmptyState title="No structure available">The reference architecture has no nodes to inspect.</EmptyState>,
    footer: <><span><span className="local-indicator" />Live reference</span><span>{reference.nodes.filter((node) => node.kind === "directory").length} folders <span className="footer-dot">·</span> {reference.nodes.filter((node) => node.kind === "file").length} files <span className="footer-dot">·</span> feature-layered v{reference.version}</span></>,
    children: <>
      <div className="explorer-heading"><div><span className="section-label">PROJECT FILES</span><span className="entry-count">{reference.nodes.length}</span></div><div className="explorer-actions"><TreeGuide /><Tooltip content="Expand all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Expand all" onClick={() => setCollapsed(new Set())}><ChevronDownIcon /></IconButton></Tooltip><Tooltip content="Collapse all folders"><IconButton size="1" variant="ghost" color="gray" aria-label="Collapse all" onClick={() => setCollapsed(new Set(reference.nodes.map((node) => node.path)))}><ChevronRightIcon /></IconButton></Tooltip></div></div>
      {tree.length ? <ReferenceRows nodes={tree} collapsed={collapsed} toggle={toggle} selected={selected?.path ?? ""} select={setSelectedPath} searching={Boolean(search.trim())} /> : <EmptyState title="No matching files or folders">Try a role, a folder name or a rule ID.</EmptyState>}
      <div className="explorer-footnote"><InfoCircledIcon /><span>A reference layout for your next project. Select a node to explore its responsibility.</span></div>
    </>,
  });
}
