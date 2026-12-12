import type { ArchitectureEdit } from "@explorer/shared/ui/architecture/model/architecture-edit.types.js";
import type { ArchitectureChangeComparison, ArchitecturePolicyModel, PolicyEffectComparisonEntry } from "@monoatlas/analyzer/architecture";

export interface ContractHistoryEntry {
  revision: number;
  edit: ArchitectureEdit;
  changes: readonly PolicyEffectComparisonEntry[];
  transitions: readonly ArchitectureChangeComparison[];
  beforeModel: ArchitecturePolicyModel;
  afterModel: ArchitecturePolicyModel;
}
