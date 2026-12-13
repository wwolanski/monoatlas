import type {
  RuleInspectionRule, RuleArchitectureMapping,
} from "#src/features/rules/domain/registry/model.types.js";
import {
  getRuleInspection as implementGetRuleInspection, getRuleGuide as implementGetRuleGuide,
} from "#src/features/rules/domain/registry/rule-guide.js";

export const publicGetRuleInspection: (code: string) => {
  apiVersion: string;
  rule: RuleInspectionRule;
  configuration: {
    path: string;
    defaults: { enabled: boolean; severity: string; exceptions: readonly string[] };
    options: { supported: boolean; schema: { properties?: Record<string, {
      type?: string | readonly string[]; description?: string; default?: unknown; enum?: readonly unknown[]; "x-defaultFrom"?: string;
    }> } };
    inputs: readonly { path: string; description: string; role: string }[];
    examples: readonly { description: string; config: Record<string, unknown> }[];
    providerOptions: { exposed: boolean; reason: string };
    architecture: RuleArchitectureMapping;
    schema: Record<string, unknown>;
  };
} = implementGetRuleInspection;

export const getRuleGuide: () => {
  targets: readonly {
    provider: string; integration: string; rule: string; element: string; recognition: string;
    profiles: readonly ("client" | "server" | "package" | "repository")[];
  }[];
  relatedRules: readonly string[];
  possibleWorkspaces: readonly ("client" | "server" | "package")[]; code: string; category: string; categoryLabel: string; groupOrder: number; groupId: string; family: string; kind: "rule" | "project-validation"; summary: string; reason: string; fix: string; severity: string; group: string }[] = implementGetRuleGuide;
