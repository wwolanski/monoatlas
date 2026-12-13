import type {
  DecisionReferenceArchitecture,
} from "#src/features/architecture/index.js";
import {
  resolveRuleApplications as implementResolveRuleApplications,
} from "#src/features/rules/composition/rule-applications.js";
import type { RuleApplicationModel } from "#src/features/rules/domain/rule-applications.types.js";

export const publicResolveRuleApplications = implementResolveRuleApplications as (input?: {
  readonly references?: readonly DecisionReferenceArchitecture[];
  /** Observed package layer roots. Flat packages have no role applications. */
  readonly packageRoles?: readonly { readonly owner: string; readonly packagePath: string; readonly path: string; readonly excludedPaths?: readonly string[]; readonly role: string; readonly layout: "layered" | "feature-layered" | "auto" }[];
  readonly rules?: Readonly<Record<string, unknown>>;
  readonly registry?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}) => RuleApplicationModel;
