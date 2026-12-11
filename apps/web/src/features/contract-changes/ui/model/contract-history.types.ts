import type { ArchitectureChangeComparison, ArchitecturePolicyModel, PolicyEffectComparisonEntry } from "@monoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";

export interface ContractHistoryEntry {
  revision: number;
  edit: ArchitectureEdit;
  changes: readonly PolicyEffectComparisonEntry[];
  transitions: readonly ArchitectureChangeComparison[];
  beforeModel: ArchitecturePolicyModel;
  afterModel: ArchitecturePolicyModel;
}
