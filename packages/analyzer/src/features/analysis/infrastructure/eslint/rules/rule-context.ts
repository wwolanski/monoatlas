import type { StateSettings } from "#src/features/analysis/infrastructure/eslint/state-contract-settings.js";
import type { classifyTestFile } from "#src/features/repository/observations.js";

import type { TSESLint, TSESTree } from "@typescript-eslint/utils";

export type Node = TSESTree.Node;
export type Context = TSESLint.RuleContext<string, readonly unknown[]>;
export type Listeners = TSESLint.RuleListener;
export type Rule<Messages extends string = string, Options extends readonly unknown[] = []> = TSESLint.RuleModule<Messages, Options>;
export type EntryOptions = [{ entrypoints?: string[] }?];

export type Settings = StateSettings & NonNullable<Parameters<typeof classifyTestFile>[1]> & {
  publicEntrypoints?: string[];
  packagePolicy?: { enabled?: boolean };
};

export function ruleSettings(context: Pick<Context, "settings">): Settings {
  return (context.settings?.monoatlas ?? {});
}
