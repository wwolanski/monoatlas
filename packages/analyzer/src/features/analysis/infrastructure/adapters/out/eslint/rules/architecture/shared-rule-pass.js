/** Share one AST listener set across public rule IDs that use the same facts. */
const passes = new WeakMap();

export function sharedRulePass(context, key, createListeners, subscribe) {
  let rules = passes.get(context.sourceCode);
  if (!rules) {
    rules = new Map();
    passes.set(context.sourceCode, rules);
  }
  let pass = rules.get(key);
  if (!pass) {
    const subscribers = new Set();
    pass = { subscribers, listeners: createListeners((...args) => {
      for (const listener of subscribers) listener(...args);
    }) };
    rules.set(key, pass);
  }
  pass.subscribers.add(subscribe);
  if (pass.installed) return {};
  pass.installed = true;
  return pass.listeners;
}
