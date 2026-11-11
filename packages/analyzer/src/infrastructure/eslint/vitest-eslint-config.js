import vitest from "@vitest/eslint-plugin";
import { resolveClientTesting, resolvePackageTesting } from "#src/domain/architecture/client-testing.js";
import { vitestMessages } from "#src/domain/rules/registry/vitest/index.js";
import { createUpstreamRuleAdapter } from "#src/infrastructure/eslint/upstream-rule-adapter.js";

function mappingsFromRegistry() {
  const mappings = {};
  for (const definition of Object.values(vitestMessages)) {
    for (const executor of definition.executors) {
      const messageIds = executor.messageIds;
      if (!messageIds) continue;
      const rule = executor.rule.slice("vitest/".length);
      const mapping = mappings[rule] ?? { messageIds: {}, publicIds: [] };
      if (!mapping.publicIds.includes(definition.code)) mapping.publicIds.push(definition.code);
      for (const outputMessageId of messageIds) {
        const delimiter = outputMessageId.indexOf("::");
        if (delimiter < 0 || outputMessageId.slice(0, delimiter) !== definition.code) {
          throw new TypeError(`Invalid Vitest adapter message ID: ${outputMessageId}`);
        }
        const providerMessageId = outputMessageId.slice(delimiter + 2);
        if (mapping.messageIds[providerMessageId] && mapping.messageIds[providerMessageId] !== definition.code) {
          throw new TypeError(`Conflicting Vitest mapping for ${rule}/${providerMessageId}`);
        }
        mapping.messageIds[providerMessageId] = definition.code;
      }
      mappings[rule] = mapping;
    }
  }
  return mappings;
}

function createMappedVitestPlugin({ ruleControls = {}, root = process.cwd() } = {}) {
  const adapter = createUpstreamRuleAdapter({
    plugin: vitest,
    namespace: "vitest",
    mappings: mappingsFromRegistry(),
    ruleControls,
    root,
  });
  return { ...vitest, rules: { ...vitest.rules, ...adapter.rules } };
}

/** Apply Vitest's recommended rules only to explicit client and package test files. */
export function createVitestEslintConfigs({ paths = {}, testing = {}, packagePlans = null, ruleControls = {}, root = process.cwd() } = {}) {
  const client = testing.client;
  const plans = [...(client ? [resolveClientTesting(paths, client)] : []),
    ...(packagePlans ?? (testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry)))];
  const plugin = createMappedVitestPlugin({ ruleControls, root });
  return plans.map((resolved) => ({
    ...vitest.configs.recommended,
    name: `repoatlas/vitest/${resolved.root}`,
    files: resolved.include,
    ignores: resolved.exclude,
    plugins: { ...vitest.configs.recommended.plugins, vitest: plugin },
  }));
}

export { vitest as vitestEslintPlugin };
