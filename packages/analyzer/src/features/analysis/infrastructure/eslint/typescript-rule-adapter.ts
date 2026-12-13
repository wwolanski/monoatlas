import tseslint from "typescript-eslint";

import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.js";
import { createVitestTypedContextRules } from "#src/features/analysis/infrastructure/eslint/vitest-typed-context.js";
import { misusedPromiseMessages } from "#src/features/rules/index.js";

import type { Linter } from "eslint";

function misusedPromiseMapping() {
  const mapping: { messageIds: Record<string, string>; publicIds: string[] } = { messageIds: {}, publicIds: [] };
  for (const definition of Object.values(misusedPromiseMessages)) {
    const executor = definition.executors[0];
    if (!mapping.publicIds.includes(definition.code)) mapping.publicIds.push(definition.code);
    for (const outputMessageId of executor.messageIds ?? []) {
      const separator = outputMessageId.indexOf("::");
      if (separator < 0 || outputMessageId.slice(0, separator) !== definition.code) {
        throw new TypeError(`Invalid TypeScript adapter message ID: ${outputMessageId}`);
      }
      mapping.messageIds[outputMessageId.slice(separator + 2)] = definition.code;
    }
  }
  return { "no-misused-promises": mapping };
}

export function adaptTypeScriptRuleConfig(config: ReturnType<typeof tseslint.config> | Linter.Config[], { ruleControls = {}, root = process.cwd() } = {}): { plugin: {rules: ReturnType<typeof createVitestTypedContextRules>; meta: {name: string}}; config: Linter.Config[] } {
  const upstream = tseslint.plugin as typeof tseslint.plugin & { rules: Record<string, unknown> };
  const adapter = createUpstreamRuleAdapter({
    plugin: upstream,
    namespace: "@typescript-eslint",
    mappings: misusedPromiseMapping(),
    ruleControls,
    root,
  });
  const plugin = { ...tseslint.plugin, rules: {
    ...upstream.rules,
    ...adapter.rules,
    ...createVitestTypedContextRules(upstream.rules),
  } };
  return {
    plugin,
    config: config.map((entry) => {
      if (!entry.plugins?.["@typescript-eslint"]) return entry;
      return {
        ...entry,
        plugins: { ...entry.plugins, "@typescript-eslint": plugin },
      };
    }) as Linter.Config[],
  };
}
