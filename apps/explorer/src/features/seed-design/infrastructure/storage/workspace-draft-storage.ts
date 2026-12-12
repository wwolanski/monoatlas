import type { ProjectStorage } from "@explorer/features/seed-design/application/use-cases/browser-projects.types.js";

interface BrowserWorkspaceDraftStorage extends ProjectStorage {
  temporary: boolean;
  matchesStorageArea: (area: Storage | null) => boolean;
}

export function createBrowserWorkspaceDraftStorage(): BrowserWorkspaceDraftStorage {
  try {
    const storage = window.localStorage;
    storage.getItem("");
    return {
      temporary: false,
      keys: () => Object.keys(storage),
      getItem: (key) => storage.getItem(key),
      setItem: (key, value) => storage.setItem(key, value),
      removeItem: (key) => storage.removeItem(key),
      matchesStorageArea: (area) => area === storage,
    };
  } catch {
    const entries = new Map<string, string>();
    return {
      temporary: true,
      keys: () => [...entries.keys()],
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => { entries.set(key, value); },
      removeItem: (key) => { entries.delete(key); },
      matchesStorageArea: () => false,
    };
  }
}
