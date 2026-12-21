interface RuleExecutorIdentity {
  readonly provider: string;
  readonly integration: string;
  readonly rule: string;
}

interface RegisteredRuleExecutor extends RuleExecutorIdentity {
  readonly ruleId: string;
}

interface RuleExecutorDefinition {
  readonly code: string;
  readonly executors: readonly RuleExecutorIdentity[];
}
type RegistryWithExecutors<T extends RuleExecutorDefinition> = Record<string, Record<string, T>>;

/** Return all public rule requirements handled by one provider-side executor. */
export function selectRuleExecutors<T extends RuleExecutorDefinition>(registry: RegistryWithExecutors<T>, target: RuleExecutorIdentity): RegisteredRuleExecutor[] {
  return Object.values(registry).flatMap((category) => Object.values(category).flatMap(({ code, executors }) =>
    executors.filter(({ provider, integration, rule }) =>
      provider === target.provider && integration === target.integration && rule === target.rule)
      .map(({ provider, integration, rule }) => ({ ruleId: code, provider, integration, rule }))));
}
