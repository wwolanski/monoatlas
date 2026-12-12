import { comparePolicyEffects, type ArchitectureChangeComparison, type ArchitecturePolicyModel } from "@monoatlas/analyzer/architecture";
import { useState } from "react";

import { changeSummary } from "@explorer/features/contract-changes/ui/model/contract-change-presentation.js";
import type { ContractHistoryEntry } from "@explorer/features/contract-changes/ui/model/contract-history.types.js";

import type { ArchitectureEdit } from "@explorer/shared/ui/architecture/model/architecture-edit.types.js";

const NO_TRANSITIONS: readonly ArchitectureChangeComparison[] = [];

/** Keep resolved contract transitions for the lifetime of this editor session. */
export function useContractHistory(model: ArchitecturePolicyModel, edit: ArchitectureEdit | null,
  transitions: readonly ArchitectureChangeComparison[] = NO_TRANSITIONS): readonly ContractHistoryEntry[] {
  const [state, setState] = useState({ model, edit, transitions, revision: 0, entries: [] as ContractHistoryEntry[] });
  if (state.model === model && state.edit === edit && state.transitions === transitions) return state.entries;
  const changes = state.model === model ? [] : comparePolicyEffects(state.model, model).changes.filter((change) => change.status !== "unchanged");
  const guidance = transitions.filter((comparison) => comparison.contractTransition);
  const hasChanges = changes.length > 0 || guidance.length > 0;
  const revision = state.revision + (hasChanges ? 1 : 0);
  const entry: ContractHistoryEntry = { revision, changes, beforeModel: state.model, afterModel: model,
    transitions: guidance,
    edit: edit ?? { label: "Architecture configuration", owner: "repository", identity: { icon: "git-branch", color: "slate" },
      summary: changes.length === 1 ? changeSummary(changes[0]) : hasChanges ? `${changes.length} contracts and ${guidance.length} transitions affected` : `${changes.length} contracts affected` } };
  const updated = { model, edit, transitions, revision, entries: hasChanges ? [entry, ...state.entries] : state.entries };
  setState(updated);
  return updated.entries;
}
