import { buildReferenceTree, filterReferenceTree } from "@web/features/architecture-explorer/ui/model/reference-tree.js";
import type { ReferenceTreeNode } from "@web/features/architecture-explorer/ui/model/reference-tree.types.js";
import type { TreeFeedback } from "@web/features/architecture-explorer/ui/model/tree-feedback.types.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

export function createTreeFeedback(source: readonly ArchitectureReferenceNode[]): TreeFeedback {
  return { source, entries: source, flashes: new Map(), removed: new Set(), unread: new Set(), revision: 0 };
}

function visiblePaths(source: readonly ArchitectureReferenceNode[], collapsed: ReadonlySet<string>, search: string): Set<string> {
  const visible = new Set<string>();
  const visit = (nodes: readonly ReferenceTreeNode[]): void => {
    for (const node of nodes) {
      visible.add(node.path);
      if (search.trim() || !collapsed.has(node.path)) visit(node.children);
    }
  };
  visit(filterReferenceTree(buildReferenceTree(source), search));
  return visible;
}

function visibleAncestor(path: string, visible: ReadonlySet<string>): string | undefined {
  let candidate = path;
  while (candidate) {
    if (visible.has(candidate)) return candidate;
    candidate = candidate.split("/").slice(0, -1).join("/");
  }
  return undefined;
}

export function updateTreeFeedback(previous: TreeFeedback, source: readonly ArchitectureReferenceNode[], collapsed: ReadonlySet<string>, search: string,
  previousView: { collapsed: ReadonlySet<string>; search: string } = { collapsed, search }): TreeFeedback {
  const oldPaths = new Set(previous.source.map((node) => node.path));
  const newPaths = new Set(source.map((node) => node.path));
  if (source.length === previous.source.length && source.every((node) => oldPaths.has(node.path)) && !previous.removed.size) {
    return { ...previous, entries: source, source, revision: previous.revision + 1 };
  }
  const oldVisible = visiblePaths(previous.source, previousView.collapsed, previousView.search);
  const newVisible = visiblePaths(source, collapsed, search);
  const unfilteredVisible = search.trim() ? visiblePaths(source, collapsed, "") : newVisible;
  const flashes = new Map(previous.flashes);
  const removed = new Set(previous.removed);
  const unread = new Set([...previous.unread].filter((path) => newPaths.has(path)));
  const revision = previous.revision + 1;
  for (const node of source) {
    if (removed.delete(node.path)) flashes.delete(node.path);
  }
  for (const node of previous.source) {
    if (newPaths.has(node.path)) continue;
    const target = oldVisible.has(node.path) ? node.path : visibleAncestor(node.path, newVisible);
    if (target) flashes.set(target, { kind: "removed", revision });
    if (oldVisible.has(node.path)) removed.add(node.path);
  }
  for (const node of source) {
    if (oldPaths.has(node.path)) continue;
    const target = visibleAncestor(node.path, newVisible);
    if (target) flashes.set(target, { kind: "added", revision });
    // Only additions hidden behind a collapsed folder need a persistent badge.
    const unfilteredTarget = visibleAncestor(node.path, unfilteredVisible);
    if (!newVisible.has(node.path) && unfilteredTarget && unfilteredTarget !== node.path) unread.add(node.path);
  }
  // Group removed rows by the next surviving path in one pass, even for whole deleted subtrees.
  const before = new Map<string, ArchitectureReferenceNode[]>();
  let pending: ArchitectureReferenceNode[] = [];
  for (const node of previous.entries) {
    if (removed.has(node.path)) pending.push(node);
    else if (pending.length && newPaths.has(node.path)) {
      before.set(node.path, pending);
      pending = [];
    }
  }
  const entries: ArchitectureReferenceNode[] = [];
  for (const node of source) {
    for (const departed of before.get(node.path) ?? []) entries.push(departed);
    entries.push(node);
  }
  for (const departed of pending) entries.push(departed);
  return { source, entries, flashes, removed, unread, revision };
}

export function finishTreeFeedback(state: TreeFeedback, revision: number): TreeFeedback {
  const flashes = new Map([...state.flashes].filter(([, flash]) => flash.revision !== revision));
  const removed = new Set([...state.removed].filter((path) => flashes.get(path)?.kind === "removed"));
  const entries = state.entries.filter((node) => !state.removed.has(node.path) || removed.has(node.path));
  return { ...state, flashes, removed, entries };
}
