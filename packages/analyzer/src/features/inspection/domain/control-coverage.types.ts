import type { ControlCoverage } from "#src/features/architecture/index.js";

export type ControlApplicationInspection = NonNullable<ControlCoverage["rules"][number]["applications"]>[number];

export type CoverageApplication = Pick<ControlApplicationInspection,
  "id" | "ruleId" | "owner" | "scope" | "applicability" | "target" | "parameters" | "conditions" | "origins" | "controls"> &
  { readonly unresolvedInputs?: readonly unknown[] };

type Obligation = NonNullable<ControlApplicationInspection["obligations"]>[number];

type Binding = Obligation["bindings"][number];

/** Narrow persisted run data accepted by this projection. Storage remains consumer-owned. */
export interface CoverageAssessmentEvidence {
  readonly runId: string;
  readonly planDigest: string;
  readonly freshness: "current" | "stale" | "unknown";
  readonly plan: {
    readonly applications: readonly CoverageApplication[];
    readonly obligations: readonly (Pick<Obligation, "obligationId" | "workspaceId" | "kind" | "controls" | "selection"> & {
      readonly applicationId: string; readonly ruleId: string; readonly keys: readonly string[];
    })[];
    readonly bindings: readonly Omit<Binding, "evidence">[];
    readonly owners: readonly { readonly id: string; readonly root: string; readonly owner?: Obligation["workspaceOwner"] }[];
  };
  readonly evidence: readonly (Binding["evidence"][number] & { readonly bindingId: string })[];
  readonly assessments: readonly { readonly obligationId: string; readonly applicationId: string; readonly ruleId: string;
    readonly bindingIds: readonly string[]; readonly evidenceIds: readonly string[];
    readonly verdict: "passed" | "violated" | "inconclusive" | null; readonly gaps: readonly string[]; readonly reason: string }[];
}
