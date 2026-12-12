import type { WorkspaceDraft } from "@explorer/features/seed-design/application/use-cases/workspace-draft.types.js";

export interface WorkspaceDraftPersistence {
  savedAt: string | null;
  issue: "unavailable" | "invalid" | "write-failed" | null;
  message: string | null;
  conflict: WorkspaceDraft | null;
  resolveConflict: (action: "reload" | "keep") => void;
  exportBackup: () => void;
  exportUnreadableDraft: () => void;
  restoreBackup: (source: string) => boolean;
  removeInvalidDraft: () => void;
}
