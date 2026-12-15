export interface TestBudgetInputs {
  readonly availableParallelism: number | null;
  readonly availableMemoryMiB: number | null;
  readonly userLimit?: number | null;
  readonly ciLimit?: number | null;
}

export type TestBudgetLimitSource = "cpu" | "memory" | "policy" | "user" | "ci" | "fallback";

export interface TestBudgetDecision {
  readonly status: "resolved" | "unconstrained" | "over-budget";
  readonly maxWorkers: number | null;
  readonly maxConcurrency: number | null;
  readonly limits: Readonly<{
    cpu: number | null;
    memory: number | null;
    policy: number | null;
    user: number | null;
    ci: number | null;
  }>;
  readonly sources: readonly TestBudgetLimitSource[];
  readonly warnings: readonly string[];
}
