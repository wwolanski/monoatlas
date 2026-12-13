import type { Rule } from "eslint";

// ESLint accepts TypeScript-ESLint rules at runtime, but their listeners
// receive the extended ESTree node union instead of ESLint's base union.
type ParserRule = { create: (...args: never[]) => object };

export function eslintRule(rule: ParserRule): Rule.RuleModule {
  return rule as Rule.RuleModule;
}

export function eslintPlugin(rules: Record<string, ParserRule>): { rules: Record<string, Rule.RuleModule> } {
  return { rules: rules as Record<string, Rule.RuleModule> };
}

export interface ArchitectureOverrides {
  extensions?: Record<string, boolean>;
  decisions?: Record<string, string | boolean | null>;
  layers?: Record<string, string>;
  features?: Record<string, object>;
}

export type RawLintOptions = {
  location?: string;
  enabled?: boolean;
  profile?: boolean;
  layout?: string;
  raw?: boolean;
};
