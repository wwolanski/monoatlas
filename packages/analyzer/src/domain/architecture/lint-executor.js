const ruleHosts = new Map([
  ["core-rule", "eslint"],
  ["eslint-plugin", "eslint"],
  ["custom-eslint-rule", "eslint"],
]);

export const LINT_RULE_EXECUTOR_INTEGRATIONS = Object.freeze([...ruleHosts.keys()]);

/** Return the command tool that hosts a rule executor, when one is known. */
export function lintToolForRuleExecutor(executor) {
  return ruleHosts.get(executor?.integration) ?? null;
}
