import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.types.js";
import type { SourceLintApplication } from "#src/features/analysis/domain/source-lint.types.js";
export type RuleSetting = string | number | readonly unknown[];

export interface OxlintRouteReason { code: string; kind: "capability" | "unsupported" | "configuration"; message: string }

export interface OxlintLintRule { native?: SourceLintApplication; id: string; target: string; setting: RuleSetting; typeAware?: boolean; verificationReason?: OxlintRouteReason }

export interface OxlintFileScope {
  rules: OxlintLintRule[];
  globals: Record<string, "off" | "readonly" | "writable">;
  settings: Record<string, unknown>;
  languageOptions: Record<string, unknown>;
  ruleControls: unknown;
}

export interface OxlintFallbackPlan { wholeFile: boolean; reasons: Array<{ ids: string[]; reason: OxlintRouteReason }> }

export interface OxlintPlan {
  sourceEvidence?: (completed: ReadonlyMap<string, OxlintFileScope>) => ExecutionRecord[];
  oxlint: Map<string, OxlintFileScope>;
  eslintFallback: Map<string, OxlintFallbackPlan>;
  invalidFiles: Array<{ filePath: string; messages: Array<{ ruleId: null; fatal: true; severity: 2; message: string; line?: number; column?: number }> }>;
}
