import type { Rule } from "eslint";

export interface Route {
  ruleId: string;
  providerMessageId?: string;
  message?: string;
}

export type Descriptor = Rule.ReportDescriptor & {
  message?: string;
  messageId?: string;
  monoatlasRoutes?: Route[];
  monoatlasRuleId?: string;
  monoatlasProviderMessageId?: string;
};

export type ReportInput = { descriptor: Descriptor; context: Rule.RuleContext; upstreamRule: string; stack: string };

export interface RuleMapping {
  publicIds?: string[];
  messageIds?: Record<string, string>;
  providerMessageIds?: Record<string, string[]>;
  mapReport?: (input: ReportInput) => string | Route | (string | Route)[];
}
