import { normalizeExtensionRules } from "#src/features/rules/domain/extensions.js";

/**
 * Build the flat-config entries for extension-owned rules.  The entries are
 * intentionally separate from the portable config so an extension callback
 * can inspect or modify them before the final controls are applied.
 */
export function createExtensionRuleConfig(rules = {}) {
  const normalizedRules = normalizeExtensionRules(rules);
  const pluginRules = {};
  const config = [];
  const bindings = new Map();

  for (const [ruleName, descriptor] of Object.entries(normalizedRules)) {
    pluginRules[ruleName] = descriptor.rule;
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
