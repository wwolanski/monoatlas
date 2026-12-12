import type { SemanticIdentity } from "@monoatlas/analyzer/architecture";

/** The explicit editor action that caused a resolved contract transition. */
export interface ArchitectureEdit {
  label: string;
  owner: string;
  summary: string;
  identity: SemanticIdentity;
}
