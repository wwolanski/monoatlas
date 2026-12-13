import { getRuleGuide } from "@monoatlas/analyzer/architecture";

export const rules = getRuleGuide();
export const byCode = new Map(rules.map((rule) => [rule.code, rule]));
