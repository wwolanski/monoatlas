import vitest from "@vitest/eslint-plugin";
import tsParser from "@typescript-eslint/parser";
import { resolveClientTesting, resolvePackageTesting } from "#src/domain/architecture/client-testing.js";
import { vitestMessages } from "#src/domain/rules/registry/vitest/index.js";
import { testingSuiteRunner } from "#src/infrastructure/repository/testing-system-inventory.js";
import { getRuleControl } from "#src/domain/rules/rule-controls.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { applyRuleControls } from "#src/infrastructure/eslint/eslint-rule-controls.js";
import { createUpstreamRuleAdapter } from "#src/infrastructure/eslint/upstream-rule-adapter.js";
import { withObservedVitestAssertions } from "#src/infrastructure/eslint/vitest-assertion-flow.js";

function vitestPluginWithObservedAssertions() {
  return {
    ...vitest,
    rules: { ...vitest.rules, "valid-expect": withObservedVitestAssertions(vitest.rules["valid-expect"]) },
  };
}

function mappingsFromRegistry() {
  const mappings = {};
  for (const definition of Object.values(vitestMessages)) {
    for (const executor of definition.executors) {
      const messageIds = executor.messageIds;
      if (!messageIds) continue;
      const rule = executor.rule.slice("vitest/".length);
      const mapping = mappings[rule] ?? { messageIds: {}, publicIds: [] };
      if (!mapping.publicIds.includes(definition.code)) mapping.publicIds.push(definition.code);
      for (const outputMessageId of messageIds) {
        const delimiter = outputMessageId.indexOf("::");
        if (delimiter < 0 || outputMessageId.slice(0, delimiter) !== definition.code) {
          throw new TypeError(`Invalid Vitest adapter message ID: ${outputMessageId}`);
        }
        const providerMessageId = outputMessageId.slice(delimiter + 2);
        if (mapping.messageIds[providerMessageId] && mapping.messageIds[providerMessageId] !== definition.code) {
          throw new TypeError(`Conflicting Vitest mapping for ${rule}/${providerMessageId}`);
        }
        mapping.messageIds[providerMessageId] = definition.code;
      }
      mappings[rule] = mapping;
    }
  }
  return mappings;
}

function optionsForVitestRule(ruleControls, executorRule) {
  const options = {};
  for (const definition of Object.values(vitestMessages)) {
    if (definition.executors.some((executor) => executor.rule === executorRule)) {
      Object.assign(options, getRuleControl(ruleControls, definition.code).options);
    }
  }
  return options;
}

function plansFromTestingSystem(system) {
  const owners = new Map((system.owners ?? []).map((owner) => [owner.owner, owner]));
  return (system.suites ?? []).filter((suite) => testingSuiteRunner(suite) === "vitest").map((suite) => {
    const owner = owners.get(suite.owner);
    if (!owner || !Array.isArray(suite.files?.include) || suite.files.include.length === 0) {
      throw new TypeError(`Resolved Vitest suite ${suite.id} is missing its owner or file selectors.`);
    }
    return {
      root: owner.testRoot,
      suiteId: suite.id,
      include: suite.files.include,
      exclude: suite.files.exclude ?? [],
    };
  });
}

export function createMappedVitestPlugin({ ruleControls = {}, root = process.cwd() } = {}) {
  const upstreamPlugin = vitestPluginWithObservedAssertions();
  const adapter = createUpstreamRuleAdapter({
    plugin: upstreamPlugin,
    namespace: "vitest",
    mappings: mappingsFromRegistry(),
    ruleControls,
    root,
  });
  return { ...upstreamPlugin, rules: { ...upstreamPlugin.rules, ...adapter.rules } };
}

/** Apply Vitest's recommended rules only to explicit client and package test files. */
export function createVitestEslintConfigs({ paths = {}, testing = {}, packagePlans = null, ruleControls = {}, root = process.cwd() } = {}) {
  const hasTestingSystem = testing.testingSystem && typeof testing.testingSystem === "object";
  const client = testing.client;
  const plans = hasTestingSystem
    ? plansFromTestingSystem(testing.testingSystem)
    : [...(client ? [resolveClientTesting(paths, client)] : []),
      ...(packagePlans ?? (testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry)))];
  const plugin = createMappedVitestPlugin({ ruleControls, root });
  const validExpectOptions = {
    minArgs: 1,
    maxArgs: 2,
    ...optionsForVitestRule(ruleControls, "vitest/valid-expect"),
  };
  return plans.map((resolved) => ({
    ...vitest.configs.recommended,
    name: `repoatlas/vitest/${[resolved.root === "." ? "" : resolved.root, resolved.suiteId].filter(Boolean).join("/") || "."}`,
    files: resolved.include,
    ignores: resolved.exclude,
    rules: {
      ...vitest.configs.recommended.rules,
      "vitest/valid-expect": ["error", validExpectOptions],
    },
    plugins: { ...vitest.configs.recommended.plugins, vitest: plugin },
  }));
}

/** Apply every registered Vitest requirement to an explicit managed file list. */
export function createTestingSystemVitestEslintConfig({ files = [], ruleControls = {}, root = process.cwd(), assertFunctionNames = [] } = {}) {
  if (!Array.isArray(files) || files.length === 0) return null;
  const plugin = createMappedVitestPlugin({ ruleControls, root });
  const rules = {};
  const optionsByRule = new Map();
  for (const definition of Object.values(vitestMessages)) {
    for (const executor of definition.executors) {
      if (executor.provider !== "@vitest/eslint-plugin") continue;
      rules[executor.rule] = "error";
      const options = getRuleControl(ruleControls, definition.code).options;
      if (Object.keys(options).length) optionsByRule.set(executor.rule,
        { ...(optionsByRule.get(executor.rule) ?? {}), ...options });
    }
  }
  const expectExpectOptions = { ...(optionsByRule.get("vitest/expect-expect") ?? {}) };
  if (assertFunctionNames.length) {
    expectExpectOptions.assertFunctionNames = [...new Set([
      ...(expectExpectOptions.assertFunctionNames ?? ["expect", "assert"]), ...assertFunctionNames,
    ])];
  }
  if (Object.keys(expectExpectOptions).length) optionsByRule.set("vitest/expect-expect", expectExpectOptions);
  const validExpectOptions = { minArgs: 1, maxArgs: 2, ...(optionsByRule.get("vitest/valid-expect") ?? {}) };
  optionsByRule.set("vitest/valid-expect", validExpectOptions);
  for (const [rule, options] of optionsByRule) rules[rule] = ["error", options];
  const config = {
    ...vitest.configs.recommended,
    name: "repoatlas/vitest/testing-system",
    files,
    languageOptions: {
      ...vitest.configs.recommended.languageOptions,
      parser: tsParser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
    },
    plugins: { ...vitest.configs.recommended.plugins, vitest: plugin },
    rules: { ...rules },
  };
  return applyRuleControls([config], ruleControls, lintMessageRegistry, root)[0];
}

export { vitest as vitestEslintPlugin };
