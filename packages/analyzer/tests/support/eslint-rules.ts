import type { Rule } from "eslint";

function isRule(value: unknown): value is Rule.RuleModule {
  return typeof value === "object" && value !== null && "create" in value && typeof value.create === "function";
}

/** Pass analyzer rules with specialized visitors through ESLint's plugin boundary. */
export function eslintRules(rules: Readonly<Record<string, unknown>>): Record<string, Rule.RuleModule> {
  const plugin: Record<string, Rule.RuleModule> = {};
  for (const [id, rule] of Object.entries(rules)) {
    if (!isRule(rule)) throw new TypeError(`Missing rule factory for ${id}`);
    plugin[id] = rule;
  }
  return plugin;
}
