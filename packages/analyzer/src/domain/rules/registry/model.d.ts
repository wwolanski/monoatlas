export type RuleArchitectureStatus = "unmapped" | "declared";
export type RuleEntryKind = "rule" | "project-validation";
export interface RuleContract {
  readonly kind: RuleEntryKind;
  readonly family: string;
  readonly subject: string;
  readonly parametersSchema: Readonly<Record<string, unknown>>;
  readonly templateDataSchema: Readonly<Record<string, unknown>>;
}

/** Registry metadata linking a rule to the architecture effects it enforces. */
export interface RuleArchitectureMapping {
  readonly status: RuleArchitectureStatus;
  readonly effects: readonly string[];
  readonly reason: string;
}
