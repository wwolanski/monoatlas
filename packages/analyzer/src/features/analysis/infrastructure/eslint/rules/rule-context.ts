import type { Context, Settings } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";


export function ruleSettings(context: Pick<Context, "settings">): Settings {
  return (context.settings?.monoatlas ?? {});
}
