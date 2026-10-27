import { ChevronRightIcon } from "@radix-ui/react-icons";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type CSSProperties, type MouseEvent, type ReactElement } from "react";

import { catalog, ROLES } from "@web/shared/ui/architecture/model/catalog-presentation.js";
import { FolderIcon, SemanticMark } from "@web/shared/ui/components/architecture/architecture-visuals.js";

import { cx } from "@web/features/architecture-explorer/ui/components/styles.js";
import { ProjectionStatusBadge } from "@web/features/architecture-explorer/ui/components/tree/projection-status.js";
import { policyTargetStatus } from "@web/features/architecture-explorer/ui/model/inspection-projection.js";
import type { ReferenceTreeNode } from "@web/features/architecture-explorer/ui/model/reference-tree.types.js";
import { TREE_HIGHLIGHT_DURATION_MS, TREE_LAYOUT_TRANSITION } from "@web/features/architecture-explorer/ui/model/tree-animation.js";
import type { TreeFeedback } from "@web/features/architecture-explorer/ui/model/tree-feedback.types.js";

import type { ArchitectureImportProjection, ArchitecturePolicyProjection } from "@repoatlas/analyzer/architecture";


interface ReferenceRowsProps { policyProjection?: ArchitecturePolicyProjection | null; nodes: readonly ReferenceTreeNode[]; collapsed: ReadonlySet<string>; toggle: (path: string) => void; expandChildren: (path: string) => void; selected: string; select: (path: string, owner: string) => void; searching: boolean; defaultOwner?: string; feedback: TreeFeedback & { acknowledge: (path: string) => void }; importProjection: ArchitectureImportProjection | null; importSourcePath: string | null; importSources: ReadonlySet<string>; toggleImportSource: (path: string) => void; }

function TreeFileName({ node, exampleColor }: { node: ReferenceTreeNode; exampleColor?: string }): ReactElement {
  const filename = node.path.split("/").at(-1) ?? node.path;
  const suffixStart = exampleColor ? filename.indexOf(".example.") : -1;
  const suffixEnd = suffixStart + ".example".length;
  return <span className={cx("file-name")} data-testid="file-name">
    {suffixStart < 0 ? filename : <>{filename.slice(0, suffixStart)}<span className={cx("example-file-suffix")} data-color={exampleColor}>{filename.slice(suffixStart, suffixEnd)}</span>{filename.slice(suffixEnd)}</>}
    {node.kind === "directory" && <span className={cx("folder-slash")} data-folder-indicator>/</span>}
  </span>;
}

function visibleRows(nodes: readonly ReferenceTreeNode[], collapsed: ReadonlySet<string>, searching: boolean, depth = 0): Array<{ node: ReferenceTreeNode; depth: number }> {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(searching || !collapsed.has(node.path) ? visibleRows(node.children, collapsed, searching, depth + 1) : []),
  ]);
}

function ReferenceRow({ node, depth, collapsed, toggle, expandChildren, selected, select, searching, defaultOwner = "repository", feedback, importSourcePath, importSources, toggleImportSource, importTargets, policyTargets, policyEffects }: Omit<ReferenceRowsProps, "nodes" | "importProjection" | "policyProjection"> & { node: ReferenceTreeNode; depth: number; policyEffects: ArchitecturePolicyProjection["effects"]; policyTargets: ReadonlyMap<string, ArchitecturePolicyProjection["nodes"][number]>; importTargets: ReadonlyMap<string, ArchitectureImportProjection["targets"][number]> }): ReactElement {
  const present = useIsPresent();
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
  return <div className={cx(`file-row${selected === node.path ? " is-selected" : ""}${removed ? " is-removing" : ""}${importTarget ? ` is-import-${importTarget.status}` : ""}${importingFrom ? " is-import-source" : ""}`)} data-file-row data-policy-permission={policyPermission} data-policy-presence={policyTarget ? presences.length > 1 ? "mixed" : presences[0] ?? "out-of-scope" : undefined} data-import-status={importTarget?.status} inert={!present} aria-hidden={!present || undefined} style={depthStyle} onMouseEnter={() => feedback.acknowledge(node.path)} onFocus={() => feedback.acknowledge(node.path)}>
    {flash && <span key={flash.revision} className={cx(`file-change-highlight is-${flash.kind}`)} data-testid="file-change-highlight" data-change-kind={flash.kind} aria-hidden="true" />}
    {node.children.length > 0 ? <button {...middleMouseHandlers} className={cx("tree-toggle")} aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching || removed}><ChevronRightIcon /></button> : <span className={cx("tree-toggle-placeholder")} />}
    <button {...middleMouseHandlers} className={cx("file-select")} data-testid="file-select" aria-describedby={policyStatusId} aria-label={`Inspect ${node.path}`} aria-pressed={selected === node.path} disabled={removed} onClick={() => select(node.path, node.owner ?? defaultOwner)} title={importDetails}>
      {node.module && catalog.modules[node.module]
        ? <SemanticMark identity={catalog.modules[node.module].identity} className={cx("tree-identity")} />
        : <FolderIcon role={node.role} file={node.kind === "file"} />}
      <TreeFileName node={node} exampleColor={example?.identity.color} />
      {node.kind === "directory" && node.responsibility && <span className={cx("file-responsibility")} title={node.responsibility}>{node.responsibility}</span>}
      {!removed && feedback.unread.has(node.path) && <span className={cx("file-new-marker")} data-testid="file-new-marker">NEW</span>}
      {node.contentKind === "base" && <span className={cx("template-marker base-marker")} title="Required by the architecture contract" aria-label="Required base file">base</span>}
      {node.contentKind === "starter" && <span className={cx("template-marker")} title="Optional neutral starter file">starter</span>}
      {node.contentKind === "example" && <span className={cx("template-marker example-marker")} data-testid="example-marker" data-color={example?.identity.color} title={example ? `Optional example from ${example.label}` : "Optional example content"} aria-label={example ? `Example from ${example.label}` : "Example content"}>
        {example && <SemanticMark identity={example.identity} className={cx("example-origin-icon")} />}
        <span>{example ? `example · ${example.label}` : "example"}</span>
      </span>}
      {!node.contentKind && node.template && <span className={cx("template-marker")}>template</span>}
      {!node.contentKind && node.presence === "illustrative" && <span className={cx("template-marker")}>example</span>}
      <span className={cx(`file-role role-${ROLES[node.role]?.color ?? "gray"}`)}>{ROLES[node.role]?.label ?? node.role}</span>
      <span className={cx(`coverage-marker ${node.coverage}`)} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
    </button>
    {node.kind === "directory" ? <button type="button" className={cx(`import-source-toggle${importingFrom ? " is-active" : ""}`)} aria-label={`Show allowed imports from ${node.path}`} aria-pressed={importingFrom} disabled={removed || !importSources.has(node.path)} onClick={() => toggleImportSource(node.path)} title={importSources.has(node.path) ? `Show allowed imports from ${node.path}` : "Import direction is unavailable for this folder"}><span aria-hidden="true">↗</span></button> : <span className={cx("import-source-placeholder")} aria-hidden="true" />}
    {policyTarget && policyPermission && <span className={cx("policy-row-status")}><ProjectionStatusBadge id={policyStatusId} status={policyPermission} target={policyTarget} effects={policyEffects} /></span>}
    {importTarget && <span className={cx("policy-row-status")}><ProjectionStatusBadge status={importTarget.status} importDetails={importDetails ?? ""} /></span>}
  </div>;
}

export function ReferenceRows({ nodes, ...props }: ReferenceRowsProps): ReactElement {
  const reducedMotion = useReducedMotion();
  const { importProjection, policyProjection, ...rowProps } = props;
  const importTargets = new Map(importProjection?.targets.map((target) => [target.path, target]) ?? []);
  const policyTargets = new Map(policyProjection?.nodes.map((target) => [target.path, target]) ?? []);
  const rows = visibleRows(nodes, props.collapsed, props.searching);
  const style: CSSProperties & { "--tree-highlight-duration": string } = { "--tree-highlight-duration": `${TREE_HIGHLIGHT_DURATION_MS}ms` };
  return <ul className={cx("file-tree")} data-testid="file-tree" data-inspection-mode={policyProjection ? "policy" : importProjection ? "imports" : undefined} style={style}>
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
        <ReferenceRow {...rowProps} policyEffects={policyProjection?.effects ?? []} policyTargets={policyTargets} importTargets={importTargets} node={node} depth={depth} />
      </motion.li>)}
    </AnimatePresence>
  </ul>;
}
