import type { ExpandedOperation } from "#src/features/changes/domain/change-plan-operations.types.js";
import type { ChangePlan } from "#src/features/changes/domain/change-plan.types.js";

import type fs from "node:fs";

export type Identity = Pick<fs.Stats, "dev" | "ino">;

export interface JournalStep {
  path: string; kind: ExpandedOperation["kind"]; state: "pending" | "intent" | "done" | "reverted";
  before: string | null; after?: string | null; sourceFingerprint?: string; mode?: number;
  logicalPath?: string; moveSource?: string; stage?: string; restoreStage?: string;
  identity?: Identity; beforeIdentity?: Identity; restoreIdentity?: Identity;
}

export interface Journal {
  apiVersion: "monoatlas.change-journal/v1"; plan: ChangePlan; status: string;
  steps: JournalStep[]; fingerprint?: string;
}

export interface JournalState { journal: Journal; source: string }
