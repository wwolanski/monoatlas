import { isIgnoredPath } from "#src/infrastructure/repository/ignored-path.js";
import { getControlCoverage } from "#src/domain/architecture/control-coverage.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { isRuleExcepted } from "#src/infrastructure/repository/rule-controls.js";
import { builtinEslintExecutorAvailability } from "#src/infrastructure/eslint/integration-descriptors.js";
import { lintMessageRegistry, collectRuleDefinitions } from "#src/domain/rules/registry/index.js";
import { analysisStages, availableStageExecutors } from "#src/application/analysis/stages.js";

const executorKey = (executor) => `${executor.provider}:${executor.integration}:${executor.rule}`;
const eslintIntegrations = new Set(["custom-eslint-rule", "eslint-plugin", "core-rule"]);

function builtinAvailable(executor, builtinExecutors) {
  if (eslintIntegrations.has(executor.integration)) return builtinEslintExecutorAvailability(executor) === "available";
  return builtinExecutors.has(executorKey(executor));
}

/** Runtime facts for the pure coverage projection; never execute repository code. */
export function repositoryControlCoverage({ config, rules, reviews = [], path = null,
  registry = lintMessageRegistry, execution = null, diagnostics = [], command = null,
  extension = null, stages = analysisStages } = {}) {
  const builtinExecutors = new Set(availableStageExecutors(stages).map(executorKey));
  const definitions = collectRuleDefinitions(registry).map(({ definition }) => definition);
  const controls = {};
  const exceptedRules = [];
  const availableExecutors = [];
  const unknownExecutors = [];
  const providerStates = {};
  for (const definition of definitions) {
    const control = getRuleControl(config.rules, definition.code);
    const eslintExecutors = definition.executors.filter((executor) => eslintIntegrations.has(executor.integration));
    const aliases = eslintExecutors.map((executor) => getRuleControl(config.rules, executor.rule));
    controls[definition.code] = { ...control, enabled: control.enabled && aliases.every((alias) => alias.enabled),
      exceptions: [...new Set([...control.exceptions, ...aliases.flatMap((alias) => alias.exceptions)])] };
    if (path !== null && (isRuleExcepted(config.rules, definition.code, path, { root: config.root }) ||
      eslintExecutors.some((executor) => isRuleExcepted(config.rules, executor.rule, path, { root: config.root })))) exceptedRules.push(definition.code);
    for (const executor of definition.executors) {
      const extensionAvailable = executor.integration === "repository-check" && extension?.checks?.some((check) => check.name === executor.rule && check.ruleId === definition.code) ||
        executor.integration === "custom-eslint-rule" && Object.entries(extension?.rules ?? {}).some(([name, rule]) =>
          rule.ruleId === definition.code && executor.rule === `repoatlas-custom/${name}` && typeof rule.rule?.create === "function");
      if (builtinAvailable(executor, builtinExecutors) || extensionAvailable) availableExecutors.push(executor);
      else unknownExecutors.push(executor);
      const tool = eslintIntegrations.has(executor.integration) ? "eslint" : executor.provider === "typescript" ? "typecheck" : executor.provider === "knip" ? "knip" : null;
      const selected = command === null || (tool === "eslint" ? ["check", "lint"].includes(command) :
        tool === "typecheck" ? ["check", "typecheck"].includes(command) : tool === "knip" ? ["check", "dead-code"].includes(command) : ["check", "repo"].includes(command));
      providerStates[`${executor.provider}:${executor.integration}:${executor.rule}`] = { enabled: tool ? config.tools[tool].enabled : true, selected };
    }
  }
  // An excluded parent excludes this target too. Glob matching stays in Node.
  const ignored = path !== null && isIgnoredPath(path, config.ignores);
  const ignoredRules = ignored ? definitions.filter((definition) => definition.executors.some((executor) =>
    eslintIntegrations.has(executor.integration) || executor.provider === "knip" ||
    executor.integration === "native" && ["reference-structure", "file-lines", "test-only-public-export", "client-test-layout", "client-test-tooling", "library-dependencies"].includes(executor.rule)))
    .map((definition) => definition.code) : [];
  return getControlCoverage({ rules: rules ?? definitions.map((definition) => definition.code), reviews,
    path, definitions, controls, exceptedRules, ignoredRules, availableExecutors, unknownExecutors, providerStates, execution, diagnostics });
}
