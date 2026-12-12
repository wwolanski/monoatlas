import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { createSeedDesignStore } from "@explorer/features/seed-design/application/state/store/seed-design-store.js";
import { ensureBrowserProject, projectDraftKey } from "@explorer/features/seed-design/application/use-cases/browser-projects.js";
import type { ProjectStorage } from "@explorer/features/seed-design/application/use-cases/browser-projects.types.js";
import { createWorkspaceDraft, parseWorkspaceDraft, readWorkspaceDraft, removeWorkspaceDraft, saveWorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.js";
import type { PersistedWorkspaceDraft, WorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.types.js";
import type { WorkspaceDraftPersistence } from "@explorer/features/seed-design/ui/hooks/workspace-draft.types.js";

function createTabId(): string {
  return typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function useWorkspaceDraft(
  storage: ProjectStorage & { temporary: boolean; matchesStorageArea: (area: Storage | null) => boolean },
  projectId: string,
  onDiscard: () => void,
  createStore: typeof createSeedDesignStore,
): { store: ReturnType<typeof createSeedDesignStore>; persistence: WorkspaceDraftPersistence; flush: () => void } {
  const key = projectDraftKey(projectId);
  const [initial] = useState(() => readWorkspaceDraft(storage, key));
  const [store, setStore] = useState(() => createStore(initial.draft?.document, initial.draft?.repository));
  const [savedAt, setSavedAt] = useState(initial.draft?.savedAt ?? null);
  const [issue, setIssue] = useState<"unavailable" | "invalid" | "write-failed" | null>(initial.issue);
  const [message, setMessage] = useState(initial.message);
  const [conflict, setConflict] = useState<WorkspaceDraft | null>(null);

  const [tabId] = useState(createTabId);
  const conflictRef = useRef<WorkspaceDraft | null>(null);
  const dirty = useRef(false);
  const lastSource = useRef(initial.source);
  const persist = useCallback((draft: PersistedWorkspaceDraft): void => {
    try {
      ensureBrowserProject(storage, projectId);
      const source = storage.getItem(key);
      if (source === null) throw new Error("This project was reset in another tab.");
      if (source !== lastSource.current) {
        const incoming = parseWorkspaceDraft(source);
        if (!incoming) throw new Error("The saved project changed and could not be read.");
        lastSource.current = source;
        conflictRef.current = incoming;
        setConflict(incoming);
        throw new Error("Choose which tab’s draft to keep before switching projects.");
      }
      lastSource.current = saveWorkspaceDraft(storage, draft, key);
      dirty.current = false;
      setSavedAt(draft.savedAt);
      setIssue(null);
      setMessage(null);
    } catch (error) {
      dirty.current = true;
      setIssue("write-failed");
      setMessage(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }, [storage, projectId, key]);
  const flush = useCallback((): void => {
    if (conflictRef.current) throw new Error("Choose which tab’s draft to keep before switching projects.");
    if (!dirty.current) return;
    if (issue === "invalid") throw new Error("Download your draft or discard the unreadable data before switching projects.");
    persist(createWorkspaceDraft(store.getState(), tabId));
  }, [store, persist, tabId, issue]);

  useEffect(() => {
    let saveTimer: number | null = null;
    const autoSave = (): void => {
      try { flush(); } catch { /* The persistence controls display the save failure or conflict. */ }
    };
    const unsubscribe = store.subscribe(() => {
      dirty.current = true;
      setSavedAt(null);
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(autoSave, 160);
    });
    const onStorage = (event: StorageEvent): void => {
      if (event.key !== key || !storage.matchesStorageArea(event.storageArea) || !event.newValue) return;
      if (event.newValue === lastSource.current || event.newValue !== storage.getItem(key)) return;
      const incoming = parseWorkspaceDraft(event.newValue);
      if (!incoming || incoming.tabId === tabId) return;
      lastSource.current = event.newValue;
      conflictRef.current = incoming;
      setConflict(incoming);
    };
    const warnBeforeLeaving = (event: BeforeUnloadEvent): void => {
      if (!conflictRef.current && !issue) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pagehide", autoSave);
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => {
      unsubscribe();
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pagehide", autoSave);
      window.removeEventListener("beforeunload", warnBeforeLeaving);
    };
  }, [store, issue, storage, tabId, key, flush]);

  const resolveConflict = useCallback((action: "reload" | "keep"): void => {
    let incoming = conflictRef.current;
    if (!incoming) return;
    // A newer save can already be in storage while its event is queued in this tab.
    const latest = readWorkspaceDraft(storage, key);
    if (latest.draft && latest.source !== lastSource.current) {
      incoming = latest.draft;
      lastSource.current = latest.source;
    }
    conflictRef.current = null;
    setConflict(null);
    if (action === "reload") {
      dirty.current = false;
      setStore(createStore(incoming.document, incoming.repository));
      setSavedAt(incoming.savedAt);
      setIssue(null);
      setMessage(null);
      return;
    }
    try { persist(createWorkspaceDraft(store.getState(), tabId)); } catch { /* Keep the editable draft for retry or export. */ }
  }, [store, tabId, createStore, persist, storage, key]);

  const exportBackup = useCallback((): void => {
    const source = JSON.stringify(createWorkspaceDraft(store.getState(), tabId), null, 2);
    const href = URL.createObjectURL(new Blob([`${source}\n`], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "monoatlas-workspace-draft.json";
    link.click();
    URL.revokeObjectURL(href);
  }, [store, tabId]);

  const exportUnreadableDraft = useCallback((): void => {
    if (!initial.source) return;
    const href = URL.createObjectURL(new Blob([initial.source], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = href;
    link.download = "monoatlas-unreadable-draft.json";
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
    try { persist(createWorkspaceDraft(restoredStore.getState(), tabId)); } catch { /* Keep the imported backup available in this tab. */ }
    return true;
  }, [persist, tabId, createStore]);

  const removeInvalidDraft = useCallback((): void => {
    try {
      removeWorkspaceDraft(storage, key);
      setIssue(null);
      setMessage(null);
      onDiscard();
    } catch (error) {
      setIssue("unavailable");
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }, [storage, key, onDiscard]);

  const storageIssue = issue ?? (storage.temporary ? "unavailable" : null);
  const persistence = useMemo(() => ({ savedAt, issue: storageIssue, message, conflict, resolveConflict, exportBackup, exportUnreadableDraft, restoreBackup, removeInvalidDraft }),
    [savedAt, storageIssue, message, conflict, resolveConflict, exportBackup, exportUnreadableDraft, restoreBackup, removeInvalidDraft]);
  return { store, persistence, flush };
}
