import { Button } from "@radix-ui/themes";
import { ArrowRight, ChevronDown, GitFork } from "lucide-react";
import { useState, type ReactElement } from "react";

import { Badge } from "@web/shared/ui/components/badge.js";
import { Entity } from "@web/shared/ui/components/entity.js";

import styles from "@web/features/architecture-explorer/ui/components/inspector/inspector.module.css";

import type { ArchitectureImportProjection, ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";
import type { RenderRuleReference } from "@web/shared/ui/rule-reference.types.js";

export function Relationships({ imports, importing, onImports, nodes, renderRuleReference, visit }: {
  imports?: ArchitectureImportProjection | null; importing?: boolean; onImports?: () => void;
  nodes: readonly ArchitectureReferenceNode[]; renderRuleReference: RenderRuleReference; visit?: (node: ArchitectureReferenceNode) => void;
}): ReactElement {
  const [expanded, setExpanded] = useState("");
  if (!imports?.available) return <p className={styles.intro}>This location has no separate import boundary. Choose a layer folder to explore which code it can use.</p>;
  const source = imports.sourcePath;
  const parent = (path: string) => path.substring(0, path.lastIndexOf("/"));
  const nearby = nodes.filter(({ path, kind }) => path !== source && kind === "directory" && parent(path) === parent(source));
  return <section className={styles.connections}>
    <h3><Entity kind="effect" size={24} />Import direction</h3>
    <p>Imports let a file use code from another folder. Which folders can <strong>{source.split("/").at(-1)}</strong> use?</p>
    {!nearby.some((node) => imports.targets.some((target) => target.path === node.path)) &&
      <p>This folder has no sibling folders to compare. See the full tree for permissions across layers.</p>}
    {nearby.map((node) => {
      const target = imports.targets.find(({ path }) => path === node.path);
      if (!target) return null;
      const name = node.path.split("/").at(-1);
      const open = expanded === node.path;
      const tone = target.status === "allowed" ? "emerald" : target.status === "forbidden" ? "red" : "amber";
      return <div key={node.path} className={styles.permission}>
        <button type="button" aria-expanded={open} aria-label={name + " · " + target.status} onClick={() => setExpanded(open ? "" : node.path)}>
          <ArrowRight size={14} /><code>{name}</code><Badge tone={tone} variant="dot">{target.status}</Badge><ChevronDown size={14} /></button>
        {open && <div>{target.reasons.map((reason) => <p key={reason}>{reason}</p>)}
          {target.ruleIds.map((id) => <div key={id}>{renderRuleReference(id)}</div>)}
          {visit && <button type="button" className={styles.link} onClick={() => visit(node)}>Inspect folder<ArrowRight size={13} /></button>}</div>}
      </div>;
    })}
    <Button size="2" variant="soft" mt="3" onClick={onImports}><GitFork size={15} />{importing ? "Hide permissions" : "Show permissions in tree"}</Button>
  </section>;
}
