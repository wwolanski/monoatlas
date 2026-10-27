export type RuleArchitectureStatus = "unmapped" | "declared";
export type RuleEntryKind = "rule" | "project-validation";
export interface RuleContract {
  readonly kind: RuleEntryKind;
  readonly family: string;
  readonly subject: string;
  readonly parametersSchema: Readonly<Record<string, unknown>>;
  readonly templateDataSchema: Readonly<Record<string, unknown>>;
}

/** Human-facing and diagnostic metadata returned by static rule inspection. */
export interface RuleInspectionRule {
  readonly id: string;
  readonly kind: RuleEntryKind;
  readonly family: string;
  readonly subject: string;
  readonly templateDataSchema: Readonly<Record<string, unknown>>;
  readonly parametersSchema: Readonly<Record<string, unknown>>;
  readonly name: string;
  readonly category: string;
  readonly summary: string;
  readonly message: string;
  readonly reason: string;
  readonly details: readonly string[];
  readonly fix: string;
  readonly capability: string | null;
  readonly certainty: string;
  readonly provider: string | null;
  readonly tags: readonly string[];
  readonly executors: readonly {
    readonly provider: string;
    readonly integration: string;
    readonly rule: string;
    readonly file?: string;
    readonly messageIds?: readonly string[];
  }[];
}

/** Registry metadata linking a rule to the architecture effects it enforces. */
export interface RuleArchitectureMapping {
  readonly status: RuleArchitectureStatus;
  readonly effects: readonly string[];
  readonly reason: string;
}
