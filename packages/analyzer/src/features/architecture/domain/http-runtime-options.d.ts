import type { ArchitectureJsonSchema } from "#src/features/architecture/domain/model.js";
import type { FastifyRuntimeOptions, RepositoryModelIssue } from "#src/features/architecture/domain/repository-model.js";

export type HttpRuntimeOptionId = keyof FastifyRuntimeOptions;
export interface HttpRuntimeOptionDefinition<K extends HttpRuntimeOptionId = HttpRuntimeOptionId> {
  readonly label: string;
  readonly description: string;
  readonly schema: ArchitectureJsonSchema;
  readonly suggested: NonNullable<FastifyRuntimeOptions[K]>;
  readonly package?: string;
  readonly requires?: readonly HttpRuntimeOptionId[];
  readonly ruleIds: readonly string[];
  readonly checks: readonly { readonly rule: string; readonly parameters: readonly string[]; readonly when?: Readonly<Record<string, true>> }[];
  readonly support: {
    readonly generation: "managed" | "manual";
    readonly planning: "managed" | "manual";
    readonly evidence: "static" | "manual";
  };
}
export interface HttpRuntimeOptionsDefinition {
  readonly version: 1;
  readonly module: "http";
  readonly scope: "application";
  readonly options: { readonly [K in HttpRuntimeOptionId]: HttpRuntimeOptionDefinition<K> };
}
export interface HttpRuntimeOptionPreview {
  readonly version: 1;
  readonly changes: readonly {
    readonly id: HttpRuntimeOptionId;
    readonly before: FastifyRuntimeOptions[HttpRuntimeOptionId];
    readonly after: FastifyRuntimeOptions[HttpRuntimeOptionId];
    readonly source: "application-declaration" | "explicitly-disabled";
    readonly definition: HttpRuntimeOptionDefinition;
  }[];
  readonly issues: readonly RepositoryModelIssue[];
}
export const httpRuntimeOptionsSchema: ArchitectureJsonSchema;
export const httpRuntimeOptionRuleIds: readonly string[];
export function getHttpRuntimeOptionChecks(selected: FastifyRuntimeOptions | undefined): readonly {
  readonly ruleId: string;
  readonly activation: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}[];
export function getHttpRuntimeOptionsDefinition(): HttpRuntimeOptionsDefinition;
export function getDisabledHttpRuntimeOptions(): FastifyRuntimeOptions;
export function validateHttpRuntimeOptions(input: unknown, field?: string): readonly RepositoryModelIssue[];
export function previewHttpRuntimeOptions(before: unknown, after: unknown): HttpRuntimeOptionPreview;
