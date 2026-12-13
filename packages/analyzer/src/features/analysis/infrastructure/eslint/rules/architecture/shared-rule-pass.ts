import type { Context, Listeners } from "#src/features/analysis/infrastructure/eslint/rules/rule-context.types.js";

type Subscriber<Args extends unknown[]> = (...args: Args) => void;

/** Each key identifies one listener set and its dispatch signature per source. */
const passes = new WeakMap<Context["sourceCode"], Map<string, unknown>>();

export function sharedRulePass<Args extends unknown[]>(
  context: Context,
  key: string,
  createListeners: (dispatch: Subscriber<Args>) => Listeners,
  subscribe: Subscriber<Args>,
): Listeners {
  let rules = passes.get(context.sourceCode);
  if (!rules) {
    rules = new Map();
    passes.set(context.sourceCode, rules);
  }
  const existing = rules.get(key) as Set<Subscriber<Args>> | undefined;
  if (existing) {
    existing.add(subscribe);
    return {};
  }
  const subscribers = new Set<Subscriber<Args>>();
  const listeners = createListeners((...args) => {
    for (const listener of subscribers) listener(...args);
  });
  subscribers.add(subscribe);
  rules.set(key, subscribers);
  return listeners;
}
