export type RuleArchitectureStatus = "unmapped" | "declared";

/** Registry metadata linking a rule to the architecture effects it enforces. */
export interface RuleArchitectureMapping {
  readonly status: RuleArchitectureStatus;
  readonly effects: readonly string[];
  readonly reason: string;
}
