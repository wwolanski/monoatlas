import type { ArchitectureChoiceOrigin } from "#src/features/architecture/domain/architecture-defaults.types.js";
import type { RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";

type Implementation = {
  readonly kind: "implementation";
  readonly definitionRule?: string;
  readonly useRule?: string;
  readonly bindingRule?: string;
  readonly evidence: string;
  readonly limits: string;
};

type ExistingChecks = {
  readonly kind: "runtime" | "policy";
  readonly rules: readonly string[];
  readonly evidence: string;
  readonly limits: string;
};

export type ExtensionObligation = Implementation | ExistingChecks;

export interface ResolvedExtensionObligation {
  readonly extension: string;
  readonly module: string;
  readonly owner: RepositoryOwner;
  readonly active: boolean;
  readonly blockedBy: readonly string[];
  readonly value: unknown;
  readonly source: ArchitectureChoiceOrigin | null;
  readonly parameters: Readonly<Record<string, { readonly value: unknown; readonly source: ArchitectureChoiceOrigin | null }>>;
  readonly obligation: ExtensionObligation;
}
