import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { createSeedDesignStore } from "@web/features/seed-design/application/state/store/seed-design-store.js";
import { WORKSPACE_DRAFT_STORAGE_KEY, createWorkspaceDraft, parseWorkspaceDraft, readWorkspaceDraft, removeWorkspaceDraft, saveWorkspaceDraft } from "@web/features/seed-design/application/use-cases/workspace-draft.js";
import type { WorkspaceDraft, WorkspaceDraftStorage } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";
import type { WorkspaceDraftPersistence } from "@web/features/seed-design/ui/hooks/workspace-draft.types.js";

function createTabId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useWorkspaceDraft(
  storage: WorkspaceDraftStorage & { matchesStorageArea: (area: Storage | null) => boolean },
  createStore: typeof createSeedDesignStore,
): { store: ReturnType<typeof createSeedDesignStore>; persistence: WorkspaceDraftPersistence } {
  const [initial] = useState(() => readWorkspaceDraft(storage));
  const [store, setStore] = useState(() => createStore(initial.draft?.document, initial.draft?.repository));
  const [savedAt, setSavedAt] = useState(initial.draft?.savedAt ?? null);
  const [issue, setIssue] = useState<"unavailable" | "invalid" | "write-failed" | null>(initial.issue);
  const [message, setMessage] = useState(initial.message);
  const [conflict, setConflict] = useState<WorkspaceDraft | null>(null);
  const [storageEnabled, setStorageEnabled] = useState(initial.issue !== "invalid");
  const [tabId] = useState(createTabId);
  const conflictRef = useRef<WorkspaceDraft | null>(null);
  useEffect(() => {
    if (!storageEnabled) return;
    let saveTimer: number | null = null;
    let dirty = false;
    const saveCurrentState = (): void => {
      if (!dirty || conflictRef.current) return;
      try {
        const draft = createWorkspaceDraft(store.getState(), tabId);
        saveWorkspaceDraft(storage, draft);
        dirty = false;
        setSavedAt(draft.savedAt);
        setIssue(null);
        setMessage(null);
      } catch (error) {
        setIssue("write-failed");
        setMessage(error instanceof Error ? error.message : String(error));
      }
    };
    const unsubscribe = store.subscribe(() => {
      dirty = true;
      if (conflictRef.current) return;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(saveCurrentState, 160);
    });
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== WORKSPACE_DRAFT_STORAGE_KEY || !storage.matchesStorageArea(event.storageArea) || !event.newValue) return;
      const incoming = parseWorkspaceDraft(event.newValue);
      if (!incoming || incoming.tabId === tabId) return;
      conflictRef.current = incoming;
      setConflict(incoming);
    };
    const flush = (): void => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveCurrentState();
    };
    const warnBeforeLeaving = (event: BeforeUnloadEvent): void => {
      if (!conflictRef.current && !issue) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => {
      unsubscribe();
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", warnBeforeLeaving);
    };
  }, [store, storageEnabled, issue, storage, tabId]);

  const resolveConflict = useCallback((action: "reload" | "keep"): void => {
    const incoming = conflictRef.current;
    if (!incoming) return;
    conflictRef.current = null;
    setConflict(null);
    if (action === "reload") {
      setStore(createStore(incoming.document, incoming.repository));
      setSavedAt(incoming.savedAt);
      setIssue(null);
      setMessage(null);
      return;
    }
    try {
      const draft = createWorkspaceDraft(store.getState(), tabId);
      saveWorkspaceDraft(storage, draft);
      setSavedAt(draft.savedAt);
      setIssue(null);
      setMessage(null);
    } catch (error) {
      setIssue("write-failed");
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [store, storage, tabId, createStore]);

  const exportBackup = useCallback((): void => {
    const source = JSON.stringify(createWorkspaceDraft(store.getState(), tabId), null, 2);
    const href = URL.createObjectURL(new Blob([`${source}\n`], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "repoatlas-workspace-draft.json";
    link.click();
    URL.revokeObjectURL(href);
  }, [store, tabId]);

  const exportUnreadableDraft = useCallback((): void => {
    if (!initial.source) return;
    const href = URL.createObjectURL(new Blob([initial.source], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "repoatlas-unreadable-draft.json";
    link.click();
    URL.revokeObjectURL(href);
  }, [initial.source]);

  const restoreBackup = useCallback((source: string): boolean => {
    const draft = parseWorkspaceDraft(source);
    if (!draft) return false;
    conflictRef.current = null;
    setConflict(null);
    const restoredStore = createStore(draft.document, draft.repository);
    setStore(restoredStore);
    setStorageEnabled(true);
    setSavedAt(draft.savedAt);
    try {
      const current = createWorkspaceDraft(restoredStore.getState(), tabId);
      saveWorkspaceDraft(storage, current);
      setSavedAt(current.savedAt);
      setIssue(null);
      setMessage(null);
    } catch (error) {
      setIssue("write-failed");
      setMessage(error instanceof Error ? error.message : String(error));
    }
    return true;
  }, [storage, tabId, createStore]);

  const removeInvalidDraft = useCallback((): void => {
    try {
      removeWorkspaceDraft(storage);
      setIssue(null);
      setMessage(null);
      setStorageEnabled(true);
    } catch (error) {
      setIssue("unavailable");
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [storage]);

  const persistence = useMemo(() => ({ savedAt, issue, message, conflict, resolveConflict, exportBackup, exportUnreadableDraft, restoreBackup, removeInvalidDraft }),
    [savedAt, issue, message, conflict, resolveConflict, exportBackup, exportUnreadableDraft, restoreBackup, removeInvalidDraft]);
  return { store, persistence };
}
