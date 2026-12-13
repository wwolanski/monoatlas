type RuleArchitectureStatus = "unmapped" | "declared";
type RuleEntryKind = "rule" | "project-validation";
export interface RuleContract {
  readonly kind: RuleEntryKind;
  readonly family: string;
  readonly subject: string;
  readonly parametersSchema: RuleSchema;
  readonly templateDataSchema: RuleSchema;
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

export interface RuleSchema {
  readonly [key: string]: unknown;
  readonly type?: string | readonly string[];
  readonly properties?: Readonly<Record<string, RuleSchema>>;
  readonly anyOf?: readonly RuleSchema[];
  readonly enum?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly minLength?: number;
  readonly pattern?: string;
  readonly items?: RuleSchema;
  readonly additionalProperties?: boolean | RuleSchema;
  readonly required?: readonly string[];
  readonly description?: string;
  readonly "x-defaultFrom"?: string;
}

export type RuleExecutor = RuleInspectionRule["executors"][number];

export interface RuleInput {
  readonly path: string;
  readonly role: string;
  readonly description: string;
}

export interface RuleConfiguration {
  readonly architecture: RuleArchitectureMapping;
  readonly optionsSchema: RuleSchema;
  readonly examples: readonly {
    readonly description: string;
    readonly config: Readonly<Record<string, unknown>>;
  }[];
  readonly inputs: readonly RuleInput[];
  readonly providerOptions: { readonly exposed: boolean; readonly reason: string };
}

export interface RuleConfigurationInput extends Partial<Omit<RuleConfiguration, "architecture">> {
  readonly architecture?: { readonly status: string; readonly effects: readonly string[]; readonly reason: string };
}

export interface RuleDefinitionInput {
  readonly code: string;
  readonly summary: string;
  readonly diagnosticSummary?: string;
  readonly reason: string;
  readonly details?: readonly string[];
  readonly fix: string;
  readonly executors?: readonly RuleExecutor[];
  readonly capability?: string | null;
  readonly certainty?: string;
  readonly provider?: string | null;
  readonly tags?: readonly string[];
  readonly defaultSeverity?: string;
  readonly configuration?: RuleConfigurationInput;
  readonly kind?: string;
  readonly family?: string;
  readonly subject?: string;
  readonly templateDataSchema?: RuleSchema;
  readonly parametersSchema?: RuleSchema;
}

export interface RuleDefinition extends RuleContract {
  readonly code: string;
  readonly summary: string;
  readonly diagnosticSummary?: string;
  readonly reason: string;
  readonly details: readonly string[];
  readonly fix: string;
  readonly message: string;
  readonly executors: readonly RuleExecutor[];
  readonly capability: string | null;
  readonly certainty: string;
  readonly provider: string | null;
  readonly tags: readonly string[];
  readonly defaultSeverity: "info" | "warning" | "error";
  readonly configuration: RuleConfiguration;
}

export interface RuleCandidate extends Omit<RuleDefinition, "code" | "reason" | "fix"> {
  readonly code: string | null;
  readonly reason: string | null;
  readonly fix: string | null;
}

export type RuleRegistry<T = RuleDefinition> = Record<string, Record<string, T>>;
export interface RuleRegistration<T = RuleDefinition> {
  readonly category: string;
  readonly name: string;
  readonly definition: T;
}
