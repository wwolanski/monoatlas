import { ChevronDownIcon, ChevronRightIcon } from "@radix-ui/react-icons";
import { type CSSProperties, type ReactElement } from "react";

import type { ReferenceTreeNode } from "@web/features/structure/domain/reference-tree.types.js";
import { catalog, ROLES } from "@web/features/structure/ui/structure-model.js";
import { FolderIcon, SemanticMark } from "@web/features/structure/ui/structure-visuals.js";

interface ReferenceRowsProps { nodes: readonly ReferenceTreeNode[]; depth?: number; collapsed: ReadonlySet<string>; toggle: (path: string) => void; selected: string; select: (path: string, owner: string) => void; searching: boolean; defaultOwner?: string; }

export function ReferenceRows({ nodes, depth = 0, collapsed, toggle, selected, select, searching, defaultOwner = "repository" }: ReferenceRowsProps): ReactElement {
  const depthStyle: CSSProperties & { "--depth": number } = { "--depth": depth };
  return <ul className={depth === 0 ? "file-tree" : "file-tree-children"}>
    {nodes.map((node) => {
      const open = searching || !collapsed.has(node.path);
      return <li key={node.path}>
        <div className={`file-row${selected === node.path ? " is-selected" : ""}`} style={depthStyle}>
          {node.children.length > 0 ? <button className="tree-toggle" aria-expanded={open} aria-label={`${open ? "Collapse" : "Expand"} ${node.path}`} onClick={() => toggle(node.path)} disabled={searching}>{open ? <ChevronDownIcon /> : <ChevronRightIcon />}</button> : <span className="tree-toggle-placeholder" />}
          <button className="file-select" aria-label={`Inspect ${node.path}`} aria-pressed={selected === node.path} onClick={() => select(node.path, node.owner ?? defaultOwner)}>
            {node.module && catalog.modules[node.module]
              ? <SemanticMark identity={catalog.modules[node.module].identity} className="tree-identity" />
              : <FolderIcon role={node.role} file={node.kind === "file"} />}
            <span className="file-name">{node.path.split("/").at(-1)}{node.kind === "directory" && <span className="folder-slash">/</span>}</span>
            {node.contentKind === "base" && <span className="template-marker base-marker">base</span>}
            {node.contentKind === "example" && <span className="template-marker">example</span>}
            {!node.contentKind && node.template && <span className="template-marker">template</span>}
            {!node.contentKind && node.presence === "illustrative" && <span className="template-marker">example</span>}
            <span className={`file-role role-${ROLES[node.role]?.color ?? "gray"}`}>{ROLES[node.role]?.label ?? node.role}</span>
            <span className={`coverage-marker ${node.coverage}`} title={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} aria-label={node.coverage === "enforced" ? "Checked boundary" : "Architectural guidance"} />
          </button>
        </div>
        {open && node.children.length > 0 && <ReferenceRows nodes={node.children} depth={depth + 1} collapsed={collapsed} toggle={toggle} selected={selected} select={select} searching={searching} defaultOwner={defaultOwner} />}
      </li>;
    })}
  </ul>;
}
