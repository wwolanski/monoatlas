import { normalizeExtensionRules } from "#src/features/rules/validation.js";

import type { Linter, Rule } from "eslint";

/**
 * Build the flat-config entries for extension-owned rules.  The entries are
 * intentionally separate from the portable config so an extension callback
 * can inspect or modify them before the final controls are applied.
 */
export function createExtensionRuleConfig(rules: unknown = {}): { config: Linter.Config[]; bindings: Map<string, Set<string>>; rules: ReturnType<typeof normalizeExtensionRules> } {
  const normalizedRules = normalizeExtensionRules(rules);
  const pluginRules: Record<string, Rule.RuleModule> = {};
  const config: Linter.Config[] = [];
  const bindings = new Map<string, Set<string>>();

  for (const [ruleName, descriptor] of Object.entries(normalizedRules)) {
    pluginRules[ruleName] = descriptor.rule as Rule.RuleModule;
    bindings.set(descriptor.ruleId, new Set([`monoatlas-custom/${ruleName}`]));
  }

  if (Object.keys(pluginRules).length === 0) {
    return { config, bindings, rules: normalizedRules };
  }

  const plugin = {
    meta: { name: "monoatlas-custom" },
    rules: pluginRules,
  };
  for (const [ruleName, descriptor] of Object.entries(normalizedRules)) {
    config.push({
      files: [...descriptor.files],
      plugins: { "monoatlas-custom": plugin },
      rules: {
        [`monoatlas-custom/${ruleName}`]: [
          descriptor.severity,
          ...descriptor.options,
        ],
      },
    });
  }

  return { config, bindings, rules: normalizedRules };
}
