import type { WorkspaceDraftStorage } from "@web/features/seed-design/application/use-cases/workspace-draft.types.js";

interface BrowserWorkspaceDraftStorage extends WorkspaceDraftStorage {
  matchesStorageArea: (area: Storage | null) => boolean;
}

/** Browser localStorage adapter. Access stays lazy so denied storage is reported by the caller. */
export function createBrowserWorkspaceDraftStorage(): BrowserWorkspaceDraftStorage {
  const localStorage = (): Storage => window.localStorage;
  return {
    getItem: (key) => localStorage().getItem(key),
    setItem: (key, value) => localStorage().setItem(key, value),
    removeItem: (key) => localStorage().removeItem(key),
    matchesStorageArea: (area) => { try { return area === localStorage(); } catch { return false; } },
  };
}
