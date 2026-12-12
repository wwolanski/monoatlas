import { buildReferenceTree, filterReferenceTree } from "@explorer/features/architecture-explorer/ui/model/reference-tree.js";
import type { ReferenceTreeNode } from "@explorer/features/architecture-explorer/ui/model/reference-tree.types.js";
import type { TreeFeedback } from "@explorer/features/architecture-explorer/ui/model/tree-feedback.types.js";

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
  const oldVisible = visiblePaths(previous.source, previousView.collapsed, previousView.search);
  const newVisible = visiblePaths(source, collapsed, search);
  const unfilteredVisible = visiblePaths(source, collapsed, "");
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
  // Keep departing rows in their original position while their highlight fades.
  const entries = [...source];
  for (let index = previous.entries.length - 1; index >= 0; index--) {
    const node = previous.entries[index];
    if (!removed.has(node.path) || newPaths.has(node.path)) continue;
    // Hidden descendants are not retained; anchor to the next surviving row.
    let nextIndex = -1;
    for (let following = index + 1; following < previous.entries.length && nextIndex < 0; following++) {
      nextIndex = entries.findIndex((entry) => entry.path === previous.entries[following].path);
    }
    entries.splice(nextIndex < 0 ? entries.length : nextIndex, 0, node);
  }
  return { source, entries, flashes, removed, unread, revision };
}

export function finishTreeFeedback(state: TreeFeedback, revision: number): TreeFeedback {
  const flashes = new Map([...state.flashes].filter(([, flash]) => flash.revision !== revision));
  const removed = new Set([...state.removed].filter((path) => flashes.get(path)?.kind === "removed"));
  const entries = state.entries.filter((node) => !state.removed.has(node.path) || removed.has(node.path));
  return { ...state, flashes, removed, entries };
}
