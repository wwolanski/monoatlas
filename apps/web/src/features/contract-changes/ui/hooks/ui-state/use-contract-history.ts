import { comparePolicyEffects, type ArchitecturePolicyModel } from "@repoatlas/analyzer/architecture";
import { useState } from "react";

import { changeSummary } from "@web/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@web/features/contract-changes/ui/model/contract-history.types.js";

import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";

/** Keep resolved contract transitions for the lifetime of this editor session. */
export function useContractHistory(model: ArchitecturePolicyModel, edit: ArchitectureEdit | null): readonly ContractHistoryEntry[] {
  const [state, setState] = useState({ model, revision: 0, entries: [] as ContractHistoryEntry[] });
  if (state.model === model) return state.entries;
  const changes = comparePolicyEffects(state.model, model).changes.filter((change) => change.status !== "unchanged");
  const revision = state.revision + (changes.length ? 1 : 0);
  const entry: ContractHistoryEntry = { revision, changes, beforeModel: state.model, afterModel: model,
    edit: edit ?? { label: "Architecture configuration", owner: "repository", identity: { icon: "git-branch", color: "slate" },
      summary: changes.length === 1 ? changeSummary(changes[0]) : `${changes.length} contracts affected` } };
  const updated = { model, revision, entries: changes.length ? [entry, ...state.entries] : state.entries };
  setState(updated);
  return updated.entries;
}
