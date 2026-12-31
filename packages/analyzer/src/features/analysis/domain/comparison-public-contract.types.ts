export interface AnalysisReportChanges {
  readonly introduced: readonly Readonly<Record<string, unknown>>[];
  readonly resolved: readonly Readonly<Record<string, unknown>>[];
  readonly unchangedCount: number;
  readonly changed: readonly { readonly before: Readonly<Record<string, unknown>>; readonly after: Readonly<Record<string, unknown>> }[];
  readonly status?: string;
  readonly uncertain?: { readonly introduced: number; readonly resolved: number };
}

export interface CompletedRulePaths {
  readonly sharedCount: number;
  readonly addedCount: number;
  readonly lost: readonly { readonly ruleId: string; readonly path: string }[];
}

export interface AnalysisReportComparison {
  readonly apiVersion: "monoatlas.analysis-comparison/v1";
  readonly status: "invalid" | "changed" | "unchanged";
  readonly validation: { readonly status: "valid" | "invalid"; readonly before: readonly unknown[]; readonly after: readonly unknown[] };
  readonly findings: AnalysisReportChanges & { readonly qualifications: readonly { readonly finding: Readonly<Record<string, unknown>>; readonly status: "removed-in-observed-scope" | "policy-or-control-changed" | "insufficient-evidence" | "still-present"; readonly reasons: readonly string[]; readonly policyChanges: readonly { readonly before: Readonly<Record<string, unknown>>; readonly after: Readonly<Record<string, unknown>> }[] }[] };
  readonly policyChanges: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly dependencies: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly publicContracts: AnalysisReportChanges & Readonly<Record<string, unknown>>;
  readonly verification: AnalysisReportChanges & Readonly<Record<string, unknown>> & {
    readonly completedRulePaths?: CompletedRulePaths;
    readonly completedRulePathsByOwner?: {
      readonly owners: readonly { readonly owner: unknown; readonly sharedCount: number; readonly addedCount: number; readonly lostCount: number; readonly unknownExecution: { readonly before: number; readonly after: number }; readonly unknownBindings: { readonly before: number | null; readonly after: number | null } }[];
      readonly unbound: { readonly before: number; readonly after: number };
      readonly unboundUnknownExecution: { readonly before: number; readonly after: number };
      readonly unboundUnknownBindings: { readonly before: number | null; readonly after: number | null };
    };
  };
  readonly freshness: Readonly<Record<string, unknown>> & {
    readonly toolchain?: {
      readonly status: string;
      readonly versionsChanged: boolean | null;
      readonly locationsChanged: boolean | null;
    };
  };
  readonly limitations: readonly string[];
}
