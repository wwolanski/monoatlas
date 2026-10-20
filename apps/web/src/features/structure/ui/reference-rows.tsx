import { ChevronRightIcon } from "@radix-ui/react-icons";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "motion/react";
import { type CSSProperties, type ReactElement } from "react";

import type { ReferenceTreeNode } from "@web/features/structure/domain/reference-tree.types.js";
import type { TreeFeedback } from "@web/features/structure/domain/tree-feedback.types.js";
import { catalog, ROLES } from "@web/features/structure/ui/structure-model.js";
import { FolderIcon, SemanticMark } from "@web/features/structure/ui/structure-visuals.js";
import { TREE_HIGHLIGHT_DURATION_MS, TREE_LAYOUT_TRANSITION } from "@web/features/structure/ui/tree-animation.js";

interface ReferenceRowsProps { nodes: readonly ReferenceTreeNode[]; collapsed: ReadonlySet<string>; toggle: (path: string) => void; selected: string; select: (path: string, owner: string) => void; searching: boolean; defaultOwner?: string; feedback: TreeFeedback & { acknowledge: (path: string) => void }; }

function visibleRows(nodes: readonly ReferenceTreeNode[], collapsed: ReadonlySet<string>, searching: boolean, depth = 0): Array<{ node: ReferenceTreeNode; depth: number }> {
  return nodes.flatMap((node) => [
    { node, depth },
    ...(searching || !collapsed.has(node.path) ? visibleRows(node.children, collapsed, searching, depth + 1) : []),
  ]);
}

function ReferenceRow({ node, depth, collapsed, toggle, selected, select, searching, defaultOwner = "repository", feedback }: Omit<ReferenceRowsProps, "nodes"> & { node: ReferenceTreeNode; depth: number }): ReactElement {
  const present = useIsPresent();
  const depthStyle: CSSProperties & { "--depth": number } = { "--depth": depth };
  const open = searching || !collapsed.has(node.path);
  const flash = feedback.flashes.get(node.path);
  const removed = feedback.removed.has(node.path);
  return <div className={`file-row${selected === node.path ? " is-selected" : ""}${removed ? " is-removing" : ""}`} inert={!present} aria-hidden={!present || undefined} style={depthStyle} onMouseEnter={() => feedback.acknowledge(node.path)} onFocus={() => feedback.acknowledge(node.path)}>
    {flash && <span key={flash.revision} className={`file-change-highlight is-${flash.kind}`} aria-hidden="true" />}
    {node.children.length > 0 ? <button className="tree-toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching || removed}><ChevronRightIcon /></button> : <span className="tree-toggle-placeholder" />}
    <button className="file-select" aria-label={`Inspect ${node.path}`} aria-pressed={selected === node.path} disabled={removed} onClick={() => select(node.path, node.owner ?? defaultOwner)}>
      {node.module && catalog.modules[node.module]
        ? <SemanticMark identity={catalog.modules[node.module].identity} className="tree-identity" />
        : <FolderIcon role={node.role} file={node.kind === "file"} />}
      <span className="file-name">{node.path.split("/").at(-1)}{node.kind === "directory" && <span className="folder-slash">/</span>}</span>
      {!removed && feedback.unread.has(node.path) && <span className="file-new-marker">NEW</span>}
      {node.contentKind === "base" && <span className="template-marker base-marker">base</span>}
      {node.contentKind === "example" && <span className="template-marker">example</span>}
      {!node.contentKind && node.template && <span className="template-marker">template</span>}
      {!node.contentKind && node.presence === "illustrative" && <span className="template-marker">example</span>}
      <span className={`file-role role-${ROLES[node.role]?.color ?? "gray"}`}>{ROLES[node.role]?.label ?? node.role}</span>
      <span className={`coverage-marker ${node.coverage}`} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
    </button>
  </div>;
}

export function ReferenceRows({ nodes, ...props }: ReferenceRowsProps): ReactElement {
  const reducedMotion = useReducedMotion();
  const rows = visibleRows(nodes, props.collapsed, props.searching);
  const style: CSSProperties & { "--tree-highlight-duration": string } = { "--tree-highlight-duration": `${TREE_HIGHLIGHT_DURATION_MS}ms` };
  return <ul className="file-tree" style={style}>
    <AnimatePresence initial={false}>
      {rows.map(({ node, depth }) => <motion.li
        key={node.path}
        className="file-tree-item"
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
        <ReferenceRow {...props} node={node} depth={depth} />
      </motion.li>)}
    </AnimatePresence>
  </ul>;
}
