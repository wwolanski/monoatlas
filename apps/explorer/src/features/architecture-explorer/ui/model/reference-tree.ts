import type { ReferenceTreeNode } from "@explorer/features/architecture-explorer/ui/model/reference-tree.types.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

interface FilteredReferenceTreeNode extends ReferenceTreeNode {
  matches?: boolean;
}

export function buildReferenceTree(nodes: readonly ArchitectureReferenceNode[]): ReferenceTreeNode[] {
  const roots: ReferenceTreeNode[] = [];
  const byPath = new Map<string, ReferenceTreeNode>(nodes.map((node) => [node.path, { ...node, children: [] }]));
  for (const node of nodes) {
    const entry = byPath.get(node.path);
    const parent = byPath.get(node.path.split("/").slice(0, -1).join("/"));
    if (!entry) continue;
    if (parent) parent.children.push(entry);
    else roots.push(entry);
  }
  const directoriesFirst = (left: ReferenceTreeNode, right: ReferenceTreeNode): number =>
    Number(right.kind === "directory") - Number(left.kind === "directory");
  const sortSiblings = (siblings: readonly ReferenceTreeNode[]): ReferenceTreeNode[] =>
    [...siblings].sort(directoriesFirst).map((sibling) => ({ ...sibling, children: sortSiblings(sibling.children) }));
  return sortSiblings(roots);
}

export function filterReferenceTree(nodes: ReferenceTreeNode[], query: string): ReferenceTreeNode[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return nodes;
  const filterNode = (node: ReferenceTreeNode): FilteredReferenceTreeNode | null => {
    const children = node.children.map(filterNode).filter((child): child is FilteredReferenceTreeNode => child !== null);
    const matches = [node.path, node.role, node.description, node.responsibility, ...(node.rules ?? [])].join(" ").toLocaleLowerCase().includes(needle);
    return matches || children.length ? { ...node, children, matches } : null;
  };
  return nodes.map(filterNode).filter((node): node is FilteredReferenceTreeNode => node !== null);
}
