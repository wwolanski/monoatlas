import tseslint from "typescript-eslint";

import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/adapters/out/eslint/upstream-rule-adapter.js";
import { createVitestTypedContextRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/vitest-typed-context.js";
import { misusedPromiseMessages } from "#src/features/rules/domain/registry/typescript/no-misused-promises.js";

function misusedPromiseMapping() {
  const mapping = { messageIds: {}, publicIds: [] };
  for (const definition of Object.values(misusedPromiseMessages)) {
    const executor = definition.executors[0];
    if (!mapping.publicIds.includes(definition.code)) mapping.publicIds.push(definition.code);
    for (const outputMessageId of executor.messageIds) {
      const separator = outputMessageId.indexOf("::");
      if (separator < 0 || outputMessageId.slice(0, separator) !== definition.code) {
        throw new TypeError(`Invalid TypeScript adapter message ID: ${outputMessageId}`);
      }
      mapping.messageIds[outputMessageId.slice(separator + 2)] = definition.code;
    }
  }
  return { "no-misused-promises": mapping };
}

export function adaptTypeScriptRuleConfig(config, { ruleControls = {}, root = process.cwd() } = {}) {
  const adapter = createUpstreamRuleAdapter({
    plugin: tseslint.plugin,
    namespace: "@typescript-eslint",
    mappings: misusedPromiseMapping(),
    ruleControls,
    root,
  });
  const plugin = { ...tseslint.plugin, rules: {
    ...tseslint.plugin.rules,
    ...adapter.rules,
    ...createVitestTypedContextRules(tseslint.plugin.rules),
  } };
  return {
    plugin,
    config: config.map((entry) => {
      if (!entry.plugins?.["@typescript-eslint"]) return entry;
      return {
        ...entry,
        plugins: { ...entry.plugins, "@typescript-eslint": plugin },
      };
    }),
  };
}
