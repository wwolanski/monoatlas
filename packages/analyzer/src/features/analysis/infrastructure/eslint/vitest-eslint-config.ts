import tsParser from "@typescript-eslint/parser";
import vitest from "@vitest/eslint-plugin";

import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { createVitestAssertionHelperCache, findVerifiedVitestAssertionHelpers } from "#src/features/analysis/infrastructure/eslint/testing-assertion-helpers.js";
import { createUpstreamRuleAdapter } from "#src/features/analysis/infrastructure/eslint/upstream-rule-adapter.js";
import { withObservedVitestAssertions } from "#src/features/analysis/infrastructure/eslint/vitest-assertion-flow.js";
import type { NativeVitestRulePlan } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.types.js";
import type { ReferenceArchitecturePaths } from "#src/features/architecture/index.js";
import { resolveClientTesting, resolvePackageTesting } from "#src/features/architecture/index.js";
import { testingSuiteRunner } from "#src/features/repository/typescript.js";
import { getRuleControl } from "#src/features/rules/controls.js";
import { lintMessageRegistry, vitestMessages } from "#src/features/rules/index.js";

import type { Linter, Rule } from "eslint";

type HelperOptions = { assertFunctionNames?: string[] };
type HelperRule = { meta?: { defaultOptions?: readonly HelperOptions[] }; create(context: Rule.RuleContext, ...options: unknown[]): unknown };
type TestPlan = { root: string; suiteId?: string; include: readonly string[]; exclude: readonly string[] };
interface VitestSystem {
  owners: readonly {owner: string; testRoot: string}[];
  suites: readonly {
    id: string;
    runner: string;
    runnerVersion?: string;
    bridgeVersion?: string | null;
    owner: string;
    files: {include: readonly string[]; exclude: readonly string[]};
  }[];
}
interface VitestOptions {
  paths?: ReferenceArchitecturePaths;
  testing?: { testingSystem?: VitestSystem; client?: object | null; packages?: readonly object[] };
  packagePlans?: readonly TestPlan[] | null;
  ruleControls?: object;
  root?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function defaultsFromOptionsSchema(schema: unknown): Record<string, unknown> {
  if (!isRecord(schema) || !isRecord(schema.properties)) return {};
  const defaults: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(schema.properties)) {
    if (isRecord(property) && Object.hasOwn(property, "default")) defaults[name] = property.default;
  }
  return defaults;
}

/** Registry-backed plan for the built-in Oxlint Vitest plugin, independent of the JS plugin pass. */
export function nativeVitestRulePlans(ruleControls: unknown = {}): NativeVitestRulePlan[] {
  const plans: NativeVitestRulePlan[] = [];
  for (const definition of Object.values(vitestMessages)) {
    for (const executor of definition.executors) {
      if (executor.provider !== "oxlint" || executor.integration !== "native") continue;
      if (!executor.rule.startsWith("vitest/")) throw new TypeError(`Invalid native Oxlint Vitest executor: ${executor.rule}`);
      const control = getRuleControl(ruleControls, definition.code);
      plans.push({
        code: definition.code,
        rule: executor.rule,
        severity: control.severity ?? definition.defaultSeverity,
        options: { ...defaultsFromOptionsSchema(definition.configuration.optionsSchema), ...control.options },
        providerOptions: definition.code === "VITEST-039" ? ["multi"] : [],
        typescriptOnly: definition.code === "VITEST-037",
      });
    }
  }
  return plans;
}
function withVerifiedVitestAssertionHelpers(rule: HelperRule, { root, cache }: { root: string; cache: ReturnType<typeof createVitestAssertionHelperCache> }) {
  return {
    ...rule,
    create(context: Rule.RuleContext, ...options: unknown[]) {
      const file = context.physicalFilename ?? context.filename;
      const sourceCode = context.sourceCode ?? context.getSourceCode();
      const assertFunctionNames = findVerifiedVitestAssertionHelpers({ root, file, source: sourceCode.text, cache });
      if (assertFunctionNames.length === 0) return rule.create(context, ...options);
      // Vitest wraps each option in a case-insensitive regexp that also matches member prefixes.
      const verifiedPatterns = assertFunctionNames.map((name) => `(?-i:${(RegExp as RegExpConstructor & { escape(value: string): string }).escape(name)})$`);

      const proxy = Object.create(context) as Rule.RuleContext;
      Object.defineProperty(proxy, "options", {
        configurable: true,
        get() {
          const configured: readonly HelperOptions[] = context.options ?? [];
          const defaults = rule.meta?.defaultOptions?.[0] ?? { assertFunctionNames: ["expect", "assert"] };
          const first = { ...defaults, ...(configured[0] ?? {}) };
          first.assertFunctionNames = [...(first.assertFunctionNames ?? []), ...verifiedPatterns];
          return [first, ...configured.slice(1)];
        },
      });
      return rule.create(proxy, ...options);
    },
  };
}

function vitestPluginWithObservedAssertions(root = process.cwd()) {
  const helperCache = createVitestAssertionHelperCache();
  const rules: Record<string, unknown> = vitest.rules;
  return {
    ...vitest,
    rules: {
      ...vitest.rules,
      "expect-expect": withVerifiedVitestAssertionHelpers(rules["expect-expect"] as HelperRule, { root, cache: helperCache }),
      "valid-expect": withObservedVitestAssertions(rules["valid-expect"] as Parameters<typeof withObservedVitestAssertions>[0]),
    },
  };
}

function mappingsFromRegistry() {
  const mappings: Record<string, { messageIds: Record<string, string>; publicIds: string[] }> = {};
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

function optionsForVitestRule(ruleControls: unknown, executorRule: string) {
  const options = {};
  for (const definition of Object.values(vitestMessages)) {
    if (definition.executors.some((executor) => executor.rule === executorRule)) {
      Object.assign(options, getRuleControl(ruleControls, definition.code).options);
    }
  }
  return options;
}

function plansFromTestingSystem(system: VitestSystem) {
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

export function createMappedVitestPlugin({ ruleControls = {}, root = process.cwd() } = {}): ReturnType<typeof vitestPluginWithObservedAssertions> {
  const upstreamPlugin = vitestPluginWithObservedAssertions(root);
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
export function createVitestEslintConfigs({ paths = {}, testing = {}, packagePlans = null, ruleControls = {}, root = process.cwd() }: VitestOptions = {}): {
  name: string;
  files: readonly string[];
  ignores: readonly string[];
  rules: Linter.RulesRecord;
  plugins: {vitest: ReturnType<typeof createMappedVitestPlugin>};
}[] {
  const hasTestingSystem = testing.testingSystem && typeof testing.testingSystem === "object";
  const client = testing.client;
  const plans: readonly TestPlan[] = hasTestingSystem && testing.testingSystem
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
    name: `monoatlas/vitest/${[resolved.root === "." ? "" : resolved.root, resolved.suiteId].filter(Boolean).join("/") || "."}`,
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
export function createTestingSystemVitestEslintConfig({ files = [], ruleControls = {}, root = process.cwd(), assertFunctionNames = [] }: { files?: string[]; root?: string; ruleControls?: object; assertFunctionNames?: string[] } = {}): Linter.Config | null {
  if (!Array.isArray(files) || files.length === 0) return null;
  const plugin = createMappedVitestPlugin({ ruleControls, root });
  const rules: Linter.RulesRecord = {};
  const optionsByRule = new Map<string, Record<string, unknown> & HelperOptions>();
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
    name: "monoatlas/vitest/testing-system",
    files,
    languageOptions: {
      ...(vitest.configs.recommended as Linter.Config).languageOptions,
      parser: tsParser,
      parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
    },
    plugins: { ...vitest.configs.recommended.plugins, vitest: plugin },
    rules: { ...rules },
  };
  const managed: Pick<Linter.Config, "files" | "rules"> = config;
  return applyRuleControls([managed], ruleControls as Record<string, { enabled: boolean }>, lintMessageRegistry, root)[0];
}
