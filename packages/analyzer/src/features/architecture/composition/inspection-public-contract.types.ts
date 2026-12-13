import type { OwnerHttpRuntimeOptionId, OwnerHttpRuntimeOptionDefinition, RepositoryModelIssue, RepositoryOwner } from "#src/features/architecture/domain/repository-model.types.js";
import type { RuleApplicationComparison } from "#src/features/rules/index.js";

export interface OwnerHttpRuntimeOptionPreview {
  readonly apiVersion: "monoatlas.owner-http-runtime-preview/v1";
  readonly version: 1;
  readonly changes: readonly { readonly id: OwnerHttpRuntimeOptionId; readonly path: string;
    readonly before: unknown; readonly after: unknown; readonly source: "application-declaration" | "explicitly-disabled";
    readonly definition: OwnerHttpRuntimeOptionDefinition }[];
  readonly issues: readonly RepositoryModelIssue[];
  readonly ruleApplications: RuleApplicationComparison | null;
  readonly target: { readonly owner: RepositoryOwner; readonly entry: string; readonly manifest: string | null } | null;
}
