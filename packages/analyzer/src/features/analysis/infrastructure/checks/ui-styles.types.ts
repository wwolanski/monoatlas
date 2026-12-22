import type { StyleIntegrityScope } from "#src/features/architecture/index.js";

export interface UiStyleApplication {
  id: string; ruleId: string; scope: StyleIntegrityScope;
  convention?: string; externalSupplies?: readonly string[]; styleSources?: readonly string[]; styleSourceScopes?: readonly StyleIntegrityScope[];
  rules?: object; unknown?: readonly string[]; exportProfileUnknown?: readonly string[];
}
