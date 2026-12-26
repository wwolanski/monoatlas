import type { RuleApplication } from "#src/features/rules/index.js";

export type SourceLintApplication = Pick<RuleApplication, "id" | "ruleId" | "parameters" | "controls">;

export interface SourceLintInput {
  applications: readonly SourceLintApplication[];
  byFile: Readonly<Record<string, readonly number[]>>;
}

export type SourceMeasurement = { max: number; value: number } | { max: number; limitation: string };
