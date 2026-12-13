import type { RuleSchema } from "#src/features/rules/domain/registry/model.types.js";

export interface RuleApplication {
  readonly id: string;
  readonly ruleId: string;
  readonly kind: "rule" | "project-validation";
  readonly family: string;
  readonly subject: string;
  readonly summary: string;
  readonly scope: "repository" | "feature";
  readonly owner: string;
  readonly target: { readonly id: string; readonly owner: string; readonly module?: string; readonly paths: readonly string[]; readonly excludedPaths?: readonly string[]; readonly selector?: Readonly<Record<string, readonly string[]>> };
  readonly parameters: Readonly<Record<string, unknown>>;
  readonly conditions: readonly unknown[];
  readonly origins: readonly unknown[];
  readonly applicability: "applicable" | "out-of-scope" | "unknown";
  readonly unresolvedInputs: readonly unknown[];
  readonly combination: "all-constraints";
  readonly controls: { readonly enabled: boolean; readonly severity: "error" | "warning" | "info"; readonly exceptions: readonly string[]; readonly options: Readonly<Record<string, unknown>> };
  readonly execution: { readonly status: "not-run" };
}

export interface RuleApplicationModel {
  readonly apiVersion: "monoatlas.rule-applications/v1";
  readonly applications: readonly RuleApplication[];
}

interface RuleApplicationChange {
  readonly id: string;
  readonly ruleId: string;
  readonly before: RuleApplication | null;
  readonly after: RuleApplication | null;
}

export interface RuleApplicationComparison {
  readonly enable: readonly RuleApplication[];
  readonly disable: readonly RuleApplication[];
  readonly change: readonly RuleApplicationChange[];
  readonly originsOnly: readonly RuleApplicationChange[];
  readonly unresolved: readonly RuleApplicationChange[];
  readonly unchanged: readonly RuleApplicationChange[];
}

export interface ApplicationInputs {
  readonly definitions: readonly {
    readonly code: string;
    readonly kind: RuleApplication["kind"];
    readonly family: string;
    readonly subject: string;
    readonly summary: string;
    readonly defaultSeverity: RuleApplication["controls"]["severity"];
    readonly parametersSchema?: RuleSchema;
  }[];
  readonly sources: readonly (Pick<RuleApplication, "ruleId" | "scope" | "owner" | "target" | "applicability"> &
    Partial<Pick<RuleApplication, "parameters" | "conditions" | "origins" | "unresolvedInputs">>)[];
  readonly rules?: Readonly<Record<string, boolean | (Partial<Omit<RuleApplication["controls"], "severity">> & { severity?: RuleApplication["controls"]["severity"] | "warn" | null })>>;
}

export type ApplicationSource = ApplicationInputs["sources"][number];
