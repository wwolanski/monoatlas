import { useCallback, useEffect, useMemo, useState } from "react";

import { TREE_HIGHLIGHT_DURATION_MS } from "@explorer/features/architecture-explorer/ui/model/tree-animation.js";
import { createTreeFeedback, finishTreeFeedback, updateTreeFeedback } from "@explorer/features/architecture-explorer/ui/model/tree-feedback.js";
import type { TreeFeedback } from "@explorer/features/architecture-explorer/ui/model/tree-feedback.types.js";

import type { ArchitectureReferenceNode } from "@monoatlas/analyzer/architecture";

export function useTreeFeedback(source: readonly ArchitectureReferenceNode[], scope: string, collapsed: ReadonlySet<string>, search: string): TreeFeedback & { acknowledge: (path: string) => void } {
  const [snapshot, setSnapshot] = useState(() => ({ scope, collapsed, search, feedback: createTreeFeedback(source), unreadByScope: new Map<string, ReadonlySet<string>>() }));
  const { feedback } = snapshot;
  if (snapshot.scope !== scope) {
    const unreadByScope = new Map(snapshot.unreadByScope);
    unreadByScope.set(snapshot.scope, feedback.unread);
    const unread = new Set(source.filter((node) => unreadByScope.get(scope)?.has(node.path)).map((node) => node.path));
    setSnapshot({ scope, collapsed, search, feedback: { ...createTreeFeedback(source), unread }, unreadByScope });
  } else if (feedback.source !== source) {
    // Source reconciliation can prune collapsed paths before feedback sees them.
    // Departing rows must use the layout the user actually saw before the edit.
    setSnapshot({ ...snapshot, collapsed, search, feedback: updateTreeFeedback(feedback, source, collapsed, search, snapshot) });
  } else if (snapshot.collapsed !== collapsed || snapshot.search !== search) {
    setSnapshot({ ...snapshot, collapsed, search });
  }
  const revisions = [...new Set([...feedback.flashes.values()].map((flash) => flash.revision))].sort().join(",");
  // Each batch owns its timer, so rapid changes do not extend older highlights.
  const [timers] = useState(() => new Map<number, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    for (const revision of revisions.split(",").filter(Boolean).map(Number)) {
      if (timers.has(revision)) continue;
      timers.set(revision, setTimeout(() => {
        timers.delete(revision);
        setSnapshot((current) => ({ ...current, feedback: finishTreeFeedback(current.feedback, revision) }));
      }, TREE_HIGHLIGHT_DURATION_MS));
    }
  }, [revisions, timers]);
  useEffect(() => () => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
  }, [scope, timers]);
  const acknowledge = useCallback((path: string): void => {
    setSnapshot((current) => {
      if (!current.feedback.unread.has(path)) return current;
      const unread = new Set(current.feedback.unread);
      unread.delete(path);
      return { ...current, feedback: { ...current.feedback, unread } };
    });
  }, []);
  return useMemo(() => ({ ...feedback, acknowledge }), [feedback, acknowledge]);
}
