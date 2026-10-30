import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { getControlCoverage } from "#src/domain/architecture/control-coverage.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleExcepted } from "#src/infrastructure/repository/rule-controls.js";
import { builtinEslintExecutorAvailability } from "#src/infrastructure/eslint/integration-descriptors.js";
import { lintMessageRegistry, collectRuleDefinitions } from "#src/domain/rules/registry/index.js";
import { analysisStages, availableStageExecutors, stageExecutorState } from "#src/application/analysis/stages.js";

const executorKey = (executor) => `${executor.provider}:${executor.integration}:${executor.rule}`;
const eslintIntegrations = new Set(["custom-eslint-rule", "eslint-plugin", "core-rule"]);

function builtinAvailable(executor, builtinExecutors) {
  if (eslintIntegrations.has(executor.integration)) return builtinEslintExecutorAvailability(executor) === "available";
  return builtinExecutors.has(executorKey(executor));
}

/** Runtime facts for the pure coverage projection; never execute repository code. */
export function repositoryControlCoverage({ config, rules, reviews = [], path = null,
  registry = lintMessageRegistry, execution = null, diagnostics = [], command = null,
  extension = null, stages = analysisStages, ruleApplications = null, eslintArgs = [] } = {}) {
  const builtinExecutors = new Set(availableStageExecutors(stages).map(executorKey));
  // A v1 client projection cannot select the v2 server executor. Keep it out
  // of this coverage join rather than letting its not-run state mask ESLint.
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition)
    .filter((definition) => config.configVersion !== 1 || !definition.executors.length ||
      definition.executors.some((executor) => executor.rule !== "server-architecture"))
    .map((definition) => config.configVersion === 1 ? { ...definition,
      executors: definition.executors.filter((executor) => executor.rule !== "server-architecture") } : definition);
  const controls = {};
  const exceptedRules = [];
  const availableExecutors = [];
  const unknownExecutors = [];
  const providerStates = {};
  for (const definition of definitions) {
    const control = getRuleControl(config.rules, definition.code);
    controls[definition.code] = control;
    if (path !== null && isRuleExcepted(config.rules, definition.code, path, { root: config.root })) exceptedRules.push(definition.code);
    for (const executor of definition.executors) {
      const extensionAvailable = executor.integration === "repository-check" && extension?.checks?.some((check) => check.name === executor.rule && check.ruleId === definition.code) ||
        executor.integration === "custom-eslint-rule" && Object.entries(extension?.rules ?? {}).some(([name, rule]) =>
          rule.ruleId === definition.code && executor.rule === `repoatlas-custom/${name}` && typeof rule.rule?.create === "function");
      if (builtinAvailable(executor, builtinExecutors) || extensionAvailable) availableExecutors.push(executor);
      else unknownExecutors.push(executor);
      providerStates[executorKey(executor)] = stageExecutorState(executor, { config, command, eslintArgs }, stages);
    }
  }
  // An excluded parent excludes this target too. Glob matching stays in Node.
  const ignored = path !== null && isIgnoredPath(path, config.ignores);
  const ignoredRules = ignored ? definitions.filter((definition) => definition.executors.length > 0 && definition.executors.every((executor) =>
    eslintIntegrations.has(executor.integration) || executor.provider === "knip" ||
    executor.integration === "native" && ["reference-structure", "style-policy", "file-lines", "test-only-public-export", "client-test-layout", "client-test-required-files", "client-test-tooling", "repository-symlink", "library-dependencies", "server-architecture"].includes(executor.rule)))
    .map((definition) => definition.code) : [];
  return getControlCoverage({ rules: rules ?? definitions.map((definition) => definition.code), reviews,
    path, definitions, controls, exceptedRules, ignoredRules, availableExecutors, unknownExecutors, providerStates, execution, diagnostics, ruleApplications });
}
