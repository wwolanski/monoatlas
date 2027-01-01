import { ChevronRightIcon } from "@radix-ui/react-icons";
import { Tooltip } from "@radix-ui/themes";
import { GitFork, ShieldCheck } from "lucide-react";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { memo, useMemo, type CSSProperties, type MouseEvent, type ReactElement } from "react";

import { catalog, ROLES } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { structureIconName, structureIconTarget } from "@web/shared/ui/architecture/model/structure-icon-registry.js";
import { owningWorkspace, workspaceKindLabels } from "@web/shared/ui/architecture/model/workspace-owners.js";
import { workspacePresentation } from "@web/shared/ui/architecture/model/workspace-presentation.js";
import { CHANGE_HIGHLIGHT_DURATION_MS } from "@web/shared/ui/change-highlight.js";
import { SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";
import { StructureIcon } from "@web/shared/ui/components/architecture/structure-icon.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";
import { navigateTreeRows } from "@web/features/architecture-explorer/ui/components/tree/tree-keyboard.js";
import { WindowedTree } from "@web/features/architecture-explorer/ui/components/tree/windowed-tree.js";
import { policyTargetStatus } from "@web/features/architecture-explorer/ui/model/inspection-projection.js";
import type { ReferenceTreeNode } from "@web/features/architecture-explorer/ui/model/reference-tree.types.js";
import { TREE_LAYOUT_TRANSITION } from "@web/features/architecture-explorer/ui/model/tree-animation.js";
import type { TreeFeedback } from "@web/features/architecture-explorer/ui/model/tree-feedback.types.js";

import type { ArchitectureImportProjection, ArchitecturePolicyProjection } from "@monoatlas/analyzer/architecture";
import type { FolderIconKind, StructureIconOverrides } from "@web/shared/ui/architecture/model/structure-icons.types.js";
import type { WorkspaceOwner } from "@web/shared/ui/architecture/model/workspace-owner.types.js";




interface ReferenceRowsProps { showRules?: (path: string, owner: string) => void; declaredIconKinds?: ReadonlyMap<string, FolderIconKind>; iconOverrides?: StructureIconOverrides; ownerGroups?: ReadonlyMap<string, string>; ownersByRoot?: ReadonlyMap<string, WorkspaceOwner>; activeOwnerRoot?: string; policyProjection?: ArchitecturePolicyProjection | null; nodes: readonly ReferenceTreeNode[]; collapsed: ReadonlySet<string>; toggle: (path: string) => void; expandChildren: (path: string) => void; selected: string; select: (path: string, owner: string) => void; searching: boolean; defaultOwner?: string; feedback: TreeFeedback & { acknowledge: (path: string) => void }; importProjection: ArchitectureImportProjection | null; importSourcePath: string | null; importSources: ReadonlySet<string>; toggleImportSource: (path: string) => void; }

function TreeFileName({ node, exampleColor }: { node: ReferenceTreeNode; exampleColor?: string }): ReactElement {
  const filename = node.path.split("/").at(-1) ?? node.path;
  const suffixStart = exampleColor ? filename.indexOf(".example.") : -1;
  const suffixEnd = suffixStart + ".example".length;
  return <span className={cx("file-name")} data-testid="file-name" title={node.path}>
    {suffixStart < 0 ? filename : <>{filename.slice(0, suffixStart)}<span className={cx("example-file-suffix")} data-color={exampleColor}>{filename.slice(suffixStart, suffixEnd)}</span>{filename.slice(suffixEnd)}</>}
    {node.kind === "directory" && <span className={cx("folder-slash")} data-folder-indicator>/</span>}
  </span>;
}

function visibleRows(nodes: readonly ReferenceTreeNode[], collapsed: ReadonlySet<string>, searching: boolean): Array<{ node: ReferenceTreeNode; depth: number }> {
  const rows: Array<{ node: ReferenceTreeNode; depth: number }> = [];
  const visit = (siblings: readonly ReferenceTreeNode[], depth: number): void => {
    for (const node of siblings) {
      rows.push({ node, depth });
      if (searching || !collapsed.has(node.path)) visit(node.children, depth + 1);
    }
  };
  visit(nodes, 0);
  return rows;
}

function TreeSelectionContents({ node, iconTarget, iconOverrides, ownerLabel, removed, feedback, example }: {
  node: ReferenceTreeNode; iconTarget: ReturnType<typeof structureIconTarget>; iconOverrides?: StructureIconOverrides;
  ownerLabel?: string; removed: boolean; feedback: TreeFeedback; example?: typeof catalog.examples[string];
}): ReactElement {
  return <>
    <StructureIcon className={cx("tree-node-icon")} target={iconTarget} name={structureIconName(iconTarget, iconOverrides)} />
    <TreeFileName node={node} exampleColor={example?.identity.color} />
    {ownerLabel && <span className={cx("workspace-type")}>{ownerLabel}</span>}
    {node.kind === "directory" && node.responsibility && <span className={cx("file-responsibility")} title={node.responsibility}>{node.responsibility}</span>}
    {!removed && feedback.unread.has(node.path) && <span className={cx("file-new-marker")} data-testid="file-new-marker">NEW</span>}
    {node.kind === "file" && node.contentKind === "base" && <span className={cx("template-marker base-marker")} title="Required by the architecture contract" aria-label="Required base file">base</span>}
    {node.contentKind === "starter" && <span className={cx("template-marker")} title="Optional neutral starter file">starter</span>}
    {node.contentKind === "example" && <span className={cx("template-marker example-marker")} data-testid="example-marker" data-color={example?.identity.color} title={example ? `Optional example from ${example.label}` : "Optional example content"} aria-label={example ? `Example from ${example.label}` : "Example content"}>
      {example && <SemanticMark identity={example.identity} className={cx("example-origin-icon")} />}
      <span>{example ? `example · ${example.label}` : "example"}</span>
    </span>}
    {!node.contentKind && node.template && <span className={cx("template-marker")}>template</span>}
    {!node.contentKind && node.presence === "illustrative" && <span className={cx("template-marker")}>example</span>}
    <span className={cx(`file-role role-${ROLES[node.role]?.color ?? "gray"}`)}>{ROLES[node.role]?.label ?? node.role}</span>
    <span className={cx(`coverage-marker ${node.coverage}`)} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
  </>;
}

function RowDecorations({ node, importingFrom, removed, importSources, toggleImportSource, showRules, policyTarget, importTarget,
  policyPermission, policyStatusId, policyEffects, importDetails, defaultOwner, onShowRules }: {
  node: ReferenceTreeNode; importingFrom: boolean; removed: boolean; importSources: ReadonlySet<string>;
  toggleImportSource: (path: string) => void; showRules?: (path: string, owner: string) => void;
  policyTarget?: ArchitecturePolicyProjection["nodes"][number]; importTarget?: ArchitectureImportProjection["targets"][number];
  policyPermission?: ReturnType<typeof policyTargetStatus>; policyStatusId?: string; policyEffects: ArchitecturePolicyProjection["effects"];
  importDetails?: string; defaultOwner: string; onShowRules: (path: string, owner: string) => void;
}): ReactElement {
  return <>
    {node.kind === "directory" ? <Tooltip content={importingFrom ? "Clear the import overlay" : "Highlight the locations this folder can import"}><button type="button" className={cx(`import-source-toggle${importingFrom ? " is-active" : ""}`)} aria-label={`Show allowed imports from ${node.path}`} aria-pressed={importingFrom} disabled={removed || !importSources.has(node.path)} onClick={() => toggleImportSource(node.path)}><GitFork size={13} strokeWidth={1.7} aria-hidden="true" /></button></Tooltip> : <span className={cx("import-source-placeholder")} aria-hidden="true" />}
    {showRules && !policyTarget && !importTarget && node.rules.length > 0 && <button type="button" className={cx("ruleCount")} aria-label={`Show rules for ${node.path}`} disabled={removed} onClick={() => onShowRules(node.path, node.owner ?? defaultOwner)}><ShieldCheck size={14} />{node.rules.length}</button>}
    {policyTarget && policyPermission && <span className={cx("policy-row-status")}><ProjectionStatusBadge id={policyStatusId} status={policyPermission} target={policyTarget} effects={policyEffects} /></span>}
    {importTarget && <span className={cx("policy-row-status")}><ProjectionStatusBadge status={importTarget.status} importDetails={importDetails ?? ""} /></span>}
  </>;
}

const ReferenceRow = memo(function ReferenceRow({ showRules, node, declaredIconKinds, iconOverrides, ownersByRoot, ownerGroups, activeOwnerRoot, depth, collapsed, toggle, expandChildren, selected, select, searching, defaultOwner = "repository", feedback, importSourcePath, importSources, toggleImportSource, importTargets, policyTargets, policyEffects }: Omit<ReferenceRowsProps, "nodes" | "importProjection" | "policyProjection" | "selected"> & { node: ReferenceTreeNode; depth: number; selected: boolean; policyEffects: ArchitecturePolicyProjection["effects"]; policyTargets: ReadonlyMap<string, ArchitecturePolicyProjection["nodes"][number]>; importTargets: ReadonlyMap<string, ArchitectureImportProjection["targets"][number]> }): ReactElement {
  const present = useIsPresent();
  const workspace = ownersByRoot?.get(node.path);
  const group = ownerGroups?.get(node.path);
  const iconTarget = structureIconTarget(node, workspace?.kind, declaredIconKinds?.get(node.path));
  const repositorySettings = node.path === ".monoatlas";
  const ownerLabel = workspace ? workspaceKindLabels[workspace.kind] : group ?? (repositorySettings ? "Repository configuration" : undefined);
  const outsideOwner = activeOwnerRoot && ownersByRoot && owningWorkspace(ownersByRoot, node.path)?.root !== activeOwnerRoot && !activeOwnerRoot.startsWith(node.path + "/");

  const depthStyle: CSSProperties & { "--depth": number } = { "--depth": depth };
  const open = searching || !collapsed.has(node.path);
  const flash = feedback.flashes.get(node.path);
  const removed = feedback.removed.has(node.path);
  const importTarget = importTargets.get(node.path);
  const policyTarget = policyTargets.get(node.path);
  const policyPermission = policyTarget ? policyTargetStatus(policyTarget) : undefined;
  const presences = [...new Set(policyTarget?.subjects.map((subject) => subject.presence))];
  const policyStatusId = policyTarget ? `policy-status-${encodeURIComponent(node.path)}` : undefined;
  const importingFrom = importSourcePath === node.path;
  const example = node.exampleSet ? catalog.examples[node.exampleSet] : undefined;
  const middleMouseHandlers = {
    onMouseDown: (event: MouseEvent<HTMLButtonElement>): void => {
      if (event.button === 1 && node.kind === "directory") event.preventDefault();
    },
    onAuxClick: (event: MouseEvent<HTMLButtonElement>): void => {
      if (event.button !== 1 || node.kind !== "directory" || searching || removed) return;
      event.preventDefault();
      expandChildren(node.path);
    },
  };
  const importDetails = importTarget ? [importTarget.reasons.join(" "), importTarget.ruleIds.length ? `Rules: ${importTarget.ruleIds.join(", ")}` : ""].filter(Boolean).join(" ") : undefined;
  return <div className={cx(`file-row${selected ? " is-selected" : ""}${removed ? " is-removing" : ""}${importTarget ? ` is-import-${importTarget.status}` : ""}${importingFrom ? " is-import-source" : ""}`)} data-file-row data-tone={workspace && workspacePresentation[workspace.kind].tone} data-workspace-kind={workspace?.kind ?? (group || repositorySettings ? "group" : undefined)} data-active-root={workspace && node.path === activeOwnerRoot || undefined} data-outside-owner={outsideOwner || undefined} data-policy-permission={policyPermission} data-policy-presence={policyTarget ? presences.length > 1 ? "mixed" : presences[0] ?? "out-of-scope" : undefined} data-import-status={importTarget?.status} inert={!present} aria-hidden={!present || undefined} style={depthStyle} onMouseEnter={() => feedback.acknowledge(node.path)} onFocus={() => feedback.acknowledge(node.path)}>
    {flash && <span key={flash.revision} className={cx(`file-change-highlight is-${flash.kind}`)} data-testid="file-change-highlight" data-change-kind={flash.kind} aria-hidden="true" />}
    {node.children.length > 0 ? <button {...middleMouseHandlers} type="button" className={cx("tree-toggle")} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching || removed}><ChevronRightIcon /></button> : <span className={cx("tree-toggle-placeholder")} />}
    <button {...middleMouseHandlers} type="button" className={cx("file-select")} data-testid="file-select" data-tree-path={node.path} aria-describedby={policyStatusId} aria-label={`Inspect ${node.path}`} aria-pressed={selected} disabled={removed} onClick={() => select(node.path, node.owner ?? defaultOwner)} title={importDetails}>
      <TreeSelectionContents node={node} iconTarget={iconTarget} iconOverrides={iconOverrides}
        ownerLabel={ownerLabel} removed={removed} feedback={feedback} example={example} />
    </button>
    <RowDecorations node={node} importingFrom={importingFrom} removed={removed} importSources={importSources} toggleImportSource={toggleImportSource}
      showRules={showRules} policyTarget={policyTarget} importTarget={importTarget} policyPermission={policyPermission}
      policyStatusId={policyStatusId} policyEffects={policyEffects} importDetails={importDetails} defaultOwner={defaultOwner} onShowRules={showRules ?? (() => undefined)} />
  </div>;
});

const noPolicyEffects: ArchitecturePolicyProjection["effects"] = [];

export function ReferenceRows({ nodes, ...props }: ReferenceRowsProps): ReactElement {
  const reducedMotion = useReducedMotion();
  const { importProjection, policyProjection, ...rowProps } = props;
  const importTargets = useMemo(() => new Map(importProjection?.targets.map((target) => [target.path, target]) ?? []), [importProjection]);
  const policyTargets = useMemo(() => new Map(policyProjection?.nodes.map((target) => [target.path, target]) ?? []), [policyProjection]);
  const policyEffects = policyProjection?.effects ?? noPolicyEffects;
  const rows = useMemo(() => visibleRows(nodes, props.collapsed, props.searching), [nodes, props.collapsed, props.searching]);
  const style: CSSProperties & { "--tree-highlight-duration": string } = { "--tree-highlight-duration": `${CHANGE_HIGHLIGHT_DURATION_MS}ms` };
  const paths = useMemo(() => rows.filter(({ node }) => !props.feedback.removed.has(node.path)).map(({ node }) => node.path), [rows, props.feedback.removed]);
  const inspection = policyProjection ? "policy" : importProjection ? "imports" : undefined;
  const renderRow = (node: ReferenceTreeNode, depth: number) =>
    <ReferenceRow {...rowProps} policyEffects={policyEffects} policyTargets={policyTargets} importTargets={importTargets} node={node} depth={depth} selected={props.selected === node.path} />;
  // Keep one rendering mode across expand, collapse and search so the list never remounts on a filter.
  if (props.feedback.entries.length >= 500) {
    return <WindowedTree rows={rows} paths={paths} selected={props.selected} style={style} inspection={inspection} renderRow={renderRow} />;
  }
  return <ul className={cx("file-tree")} data-testid="file-tree" aria-label="Repository paths"
    onKeyDown={(event) => navigateTreeRows(event, paths, (path) =>
      event.currentTarget.querySelector<HTMLButtonElement>(`[data-tree-path="${CSS.escape(path)}"]`)?.focus())}
    data-inspection-mode={inspection} style={style}>
    <AnimatePresence initial={false}>
      {rows.map(({ node, depth }) => <motion.li
        key={node.path}
        className={cx("file-tree-item")}
        data-testid="file-tree-item"
        layout={reducedMotion ? false : "position"}
        initial={{ height: 0, opacity: 0 }}
        animate={{ height: "auto", opacity: 1, x: 0 }}
        exit={{
          height: 0,
          opacity: 0,
          x: !reducedMotion && props.feedback.removed.has(node.path) ? "-100%" : 0,
          transition: {
            duration: reducedMotion ? 0 : 0.18,
            height: reducedMotion ? { duration: 0 } : { ...TREE_LAYOUT_TRANSITION, delay: props.feedback.removed.has(node.path) ? 0.18 : 0 },
          },
        }}
        transition={{ duration: reducedMotion ? 0 : 0.1, height: reducedMotion ? { duration: 0 } : TREE_LAYOUT_TRANSITION, layout: reducedMotion ? { duration: 0 } : TREE_LAYOUT_TRANSITION }}
      >
        {renderRow(node, depth)}
      </motion.li>)}
    </AnimatePresence>
  </ul>;
}
