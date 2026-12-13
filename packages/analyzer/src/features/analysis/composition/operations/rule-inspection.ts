import { packageVersion, resolveProviderRule, splitRuleId } from "#src/features/analysis/infrastructure/eslint/provider-rule-inspection.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { collectRuleDefinitions } from "#src/features/rules/validation.js";
const INSPECTION_API_VERSION = "monoatlas.provider-rule-inspection/v1";

function publicMappings(ruleId: string, registry: typeof lintMessageRegistry) {
  return collectRuleDefinitions(registry)
    .filter(({ definition }) => definition.executors.some((executor: { rule: string }) => executor.rule === ruleId))
    .map(({ definition }) => definition.code)
    .sort();
}

/** Inspect an installed upstream ESLint rule without making it a MonoAtlas control. */
export function inspectEslintRule(ruleId: string, { registry = lintMessageRegistry } = {}): {
  apiVersion: string;
  rule: {id: string; executorRuleId: string; description: string | null; docsUrl: string | null;
    type: string | null; fixable: string | null; hasSuggestions: boolean};
  provider: {id: string; version: string};
  publicRuleIds: string[];
  configuration: { controlsSupported: false };
} {
  const parsed = splitRuleId(ruleId);
  const { provider, rule } = resolveProviderRule(parsed.id);
  if (!provider) throw new Error(`Unknown ESLint provider namespace "${parsed.namespace}" for rule "${parsed.id}".`);
  if (!rule) throw new Error(`Unknown ESLint provider rule "${parsed.id}".`);

  const providerVersion = packageVersion(provider.id);
  return {
    apiVersion: INSPECTION_API_VERSION,
    rule: {
      id: parsed.id,
      executorRuleId: parsed.id,
      description: rule.meta?.docs?.description ?? null,
      docsUrl: rule.meta?.docs?.url ?? null,
      type: rule.meta?.type ?? null,
      fixable: rule.meta?.fixable ?? null,
      hasSuggestions: rule.meta?.hasSuggestions === true,
    },
    provider: { id: provider.id, version: providerVersion },
    publicRuleIds: publicMappings(parsed.id, registry),
    configuration: { controlsSupported: false },
  };
}
