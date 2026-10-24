import type { SemanticIdentity } from "@repoatlas/analyzer/architecture";

/** The explicit editor action that caused a resolved contract transition. */
export interface ArchitectureEdit {
  label: string;
  owner: string;
  summary: string;
  identity: SemanticIdentity;
}
