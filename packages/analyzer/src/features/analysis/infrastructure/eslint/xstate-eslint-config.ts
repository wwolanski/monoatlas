import { createXstateRules, xstateRules } from "#src/features/analysis/infrastructure/eslint/rules/xstate/index.js";
import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.js";
import type { RuleMapping } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.types.js";

export const xstatePlugin = { meta: { name: "monoatlas-xstate", version: "0.0.0-local" }, rules: xstateRules };

const obsoleteTargets: Record<string, [string, string]> = {
  predictableActionArguments: ["XSTATE-011", "obsolete.predictableActionArguments"],
  preserveActionOrder: ["XSTATE-011", "obsolete.preserveActionOrder"],
  cond: ["XSTATE-012", "obsolete.cond"],
  internal: ["XSTATE-013", "obsolete.internal"],
  autoForward: ["XSTATE-015", "obsolete.autoForward"],
};

function xstateMappings(): Record<string, RuleMapping> {
  const mapping = { messageIds: { final: "XSTATE-009", onDone: "XSTATE-010" }, publicIds: ["XSTATE-009", "XSTATE-010"] };
  return {
    "valid-state-config": mapping,
    "v5-config": {
      publicIds: ["XSTATE-011", "XSTATE-012", "XSTATE-013", "XSTATE-014", "XSTATE-015"],
      providerMessageIds: {
        "XSTATE-011": ["obsolete.predictableActionArguments", "obsolete.preserveActionOrder"],
        "XSTATE-012": ["obsolete.cond"],
        "XSTATE-013": ["obsolete.internal"],
        "XSTATE-014": ["eventless"],
        "XSTATE-015": ["obsolete.autoForward"],
      },
      mapReport({ descriptor }) {
        if (descriptor.messageId === "eventless") return { ruleId: "XSTATE-014", providerMessageId: "eventless" };
        if (descriptor.messageId !== "obsolete") throw new TypeError(`Unmapped XState v5 diagnostic ${descriptor.messageId}`);
        const field = typeof descriptor.data?.field === "string" ? descriptor.data.field : "<missing>";
        const target = obsoleteTargets[field];
        if (!target) throw new TypeError(`Unmapped XState v5 option ${field}`);
        return { ruleId: target[0], providerMessageId: target[1] };
      },
    },
  };
}
export function createMappedXstatePlugin({ ruleControls = {}, root = process.cwd() } = {}): { meta: typeof xstatePlugin.meta; rules: Record<string, (typeof xstateRules)[keyof typeof xstateRules] | ReturnType<typeof createUpstreamRuleAdapter>["rules"][string]> } {
  const plugin = { ...xstatePlugin, rules: createXstateRules(ruleControls, root) };
  const adapter = createUpstreamRuleAdapter({
    plugin,
    namespace: "monoatlas-xstate",
    mappings: xstateMappings(),
    ruleControls,
    root,
  });
  return { ...plugin, rules: { ...plugin.rules, ...adapter.rules } };
}

export function createXstateEslintConfigs({ files = [], ruleControls = {}, root = process.cwd() }: { files?: string[]; ruleControls?: object; root?: string } = {}): {name: string; files: string[]; plugins: {"monoatlas-xstate": ReturnType<typeof createMappedXstatePlugin>}; rules: Record<string, string>}[] {
  if (files.length === 0) return [];
  const plugin = createMappedXstatePlugin({ ruleControls, root });
  return [{
    name: "monoatlas/xstate/usage",
    files,
    plugins: { "monoatlas-xstate": plugin },
    rules: Object.fromEntries(Object.keys(xstateRules).map((name) => [`monoatlas-xstate/${name}`, "error"])),
  }];
}
