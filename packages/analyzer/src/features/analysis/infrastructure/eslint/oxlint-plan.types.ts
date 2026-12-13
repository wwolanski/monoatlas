export type RuleSetting = string | number | readonly unknown[];

export interface OxlintRouteReason { code: string; kind: "capability" | "unsupported" | "configuration"; message: string }

interface OxlintLintRule { id: string; target: string; setting: RuleSetting; typeAware?: boolean; verificationReason?: OxlintRouteReason }

export interface OxlintFileScope {
  rules: OxlintLintRule[];
  globals: Record<string, "off" | "readonly" | "writable">;
  settings: Record<string, unknown>;
  languageOptions: Record<string, unknown>;
  ruleControls: unknown;
}

export interface OxlintFallbackPlan { wholeFile: boolean; reasons: Array<{ ids: string[]; reason: OxlintRouteReason }> }

export interface OxlintPlan {
  oxlint: Map<string, OxlintFileScope>;
  eslintFallback: Map<string, OxlintFallbackPlan>;
  invalidFiles: Array<{ filePath: string; messages: Array<{ ruleId: null; fatal: true; severity: 2; message: string; line?: number; column?: number }> }>;
}
