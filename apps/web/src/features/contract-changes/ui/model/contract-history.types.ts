import type { ArchitecturePolicyModel, PolicyEffectComparisonEntry } from "@repoatlas/analyzer/architecture";
import type { ArchitectureEdit } from "@web/shared/ui/architecture/model/architecture-edit.types.js";

export interface ContractHistoryEntry {
  revision: number;
  edit: ArchitectureEdit;
  changes: readonly PolicyEffectComparisonEntry[];
  beforeModel: ArchitecturePolicyModel;
  afterModel: ArchitecturePolicyModel;
}
