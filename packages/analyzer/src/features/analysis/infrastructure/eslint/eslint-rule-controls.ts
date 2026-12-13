import {
  BOUNDARIES_RULE_NAME,
  CONTROLLED_BOUNDARIES_PLUGIN_NAME,
  CONTROLLED_BOUNDARIES_RULE_NAME,
  CONTROLLED_BOUNDARIES_WARNING_RULE_NAME,
  createControlledBoundariesPlugin,
} from "#src/features/analysis/infrastructure/eslint/controlled-boundaries.js";
import { getRuleControl } from "#src/features/rules/controls.js";

import type { Linter } from "eslint";

type Bindings = Map<string, Set<string>>;
type Controls = Record<string, unknown>;
type Definition = { code?: string; message: string; executors: { rule?: string }[] };
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isMessageDefinition(value: unknown): value is Definition {
  return (
    isRecord(value) &&
    typeof value.message === "string" &&
    Array.isArray(value.executors)
  );
}

function collectDefinitions(value: unknown, definitions: Definition[] = [], seen = new Set<object>()) {
  if (!isRecord(value) || seen.has(value)) return definitions;
  seen.add(value);

  if (isMessageDefinition(value)) {
    definitions.push(value);
    return definitions;
  }

  for (const child of Object.values(value)) {
    collectDefinitions(child, definitions, seen);
  }
  return definitions;
}

function collectConfiguredRuleNames(config: Linter.Config[]) {
  const names = new Set<string>();
  for (const entry of config) {
    if (!isRecord(entry?.rules)) continue;
    for (const ruleName of Object.keys(entry.rules)) names.add(ruleName);
  }
  return names;
}

function collectRuleBindings(registry: unknown) {
  const bindings = new Map<string, Set<string>>();
  for (const definition of collectDefinitions(registry)) {
    if (typeof definition.code !== "string" || definition.code === "") continue;
    const ruleNames = new Set<string>();
    for (const executor of definition.executors) {
      if (typeof executor?.rule === "string" && executor.rule !== "") {
        ruleNames.add(executor.rule);
      }
    }
    if (ruleNames.size > 0) bindings.set(definition.code, ruleNames);
  }
  return bindings;
}

function actualRuleName(ruleName: string) {
  return ruleName === BOUNDARIES_RULE_NAME
    ? CONTROLLED_BOUNDARIES_RULE_NAME
    : ruleName;
}

function addRuleBindingAliases(bindings: Bindings, configuredRuleNames: Set<string>) {
  const actualBindings = new Map<string, Set<string>>();
  for (const [code, ruleNames] of bindings) {
    const names = new Set<string>();
    for (const ruleName of ruleNames) {
      names.add(actualRuleName(ruleName));
      // A provider can configure either name; only the public code is a control.
      if (configuredRuleNames.has(ruleName)) names.add(ruleName);
    }
    actualBindings.set(code, names);
  }
  return actualBindings;
}

function mergeRuleBindings(registryBindings: Bindings, extensionBindings: Bindings) {
  const merged = new Map<string, Set<string>>();
  for (const [ruleId, ruleNames] of registryBindings) {
    merged.set(ruleId, new Set(ruleNames));
  }
  for (const [ruleId, ruleNames] of extensionBindings) {
    const names = merged.get(ruleId) ?? new Set<string>();
    for (const ruleName of ruleNames) names.add(ruleName);
    merged.set(ruleId, names);
  }
  return merged;
}

function validateRuleControlIds(ruleControls: Controls, configuredRuleNames: Set<string>, bindings: Bindings) {
  for (const ruleId of Object.keys(ruleControls)) {
    if (bindings.has(ruleId)) continue;
    const replacements = [...bindings]
      .filter(([, ruleNames]) => ruleNames.has(actualRuleName(ruleId)) ||
        ruleId === CONTROLLED_BOUNDARIES_WARNING_RULE_NAME && ruleNames.has(CONTROLLED_BOUNDARIES_RULE_NAME))
      .map(([code]) => code)
      .sort();
    if (replacements.length > 0 || configuredRuleNames.has(ruleId)) {
      throw new TypeError(
        `Executor identifier "${ruleId}" is not accepted in config.rules. ` +
          (replacements.length > 0
            ? `Use public MonoAtlas rule IDs: ${replacements.join(", ")}.`
            : "Register a public MonoAtlas rule ID for this executor; configure native provider options in its own configuration."),
      );
    }
    throw new Error(
      `Unknown MonoAtlas rule identifier "${ruleId}" in config.rules. ` +
        "Use a registered public MonoAtlas rule ID.",
    );
  }
}

function controlledBoundariesConfig(config: Linter.Config[], { ruleControls, repositoryRoot, registry }: { ruleControls: Controls; repositoryRoot: string; registry: unknown }): Linter.Config[] {
  const plugin = createControlledBoundariesPlugin({
    ruleControls,
    root: repositoryRoot,
    registry,
  });

  return config.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;

    const originalRule = entry.rules?.[BOUNDARIES_RULE_NAME];
    const alreadyControlledRule =
      entry.rules?.[CONTROLLED_BOUNDARIES_RULE_NAME];
    const dependenciesRule = alreadyControlledRule ?? originalRule;
    if (dependenciesRule === undefined) return entry;

    return {
      ...entry,
      plugins: {
        ...(entry.plugins ?? {}),
        [CONTROLLED_BOUNDARIES_PLUGIN_NAME]: plugin,
      },
      rules: {
        ...entry.rules,
        [CONTROLLED_BOUNDARIES_RULE_NAME]: dependenciesRule,
        [CONTROLLED_BOUNDARIES_WARNING_RULE_NAME]: Array.isArray(dependenciesRule)
          ? ["warn", ...dependenciesRule.slice(1)]
          : "warn",
        ...(originalRule === undefined
          ? {}
          : { [BOUNDARIES_RULE_NAME]: undefined }),
      },
    };
  });
}

function removeUndefinedRuleEntries(config: Linter.Config[]) {
  return config.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = Object.fromEntries(
      Object.entries(entry.rules).filter(([, value]) => value !== undefined),
    );
    return { ...entry, rules };
  });
}

function upstreamSeverityConfig(config: Linter.Config[]) {
  const plugins = Object.fromEntries(config.flatMap((entry) => Object.entries(entry.plugins ?? {})));
  return config.map((entry) => {
    if (!isRecord(entry.rules)) return entry;
    const rules = { ...entry.rules };
    for (const [name, value] of Object.entries(entry.rules)) {
      const separator = name.lastIndexOf("/");
      const namespace = name.slice(0, separator);
      const localName = name.slice(separator + 1);
      const metadata = plugins[namespace]?.rules?.[localName]?.meta as { monoatlasControls?: boolean; monoatlasUpstreamRule?: string } | undefined;
      if (metadata?.monoatlasControls !== true || metadata.monoatlasUpstreamRule !== localName) continue;
      const severity = Array.isArray(value) ? value[0] : value;
      const options = Array.isArray(value) ? value.slice(1) : [];
      const disabled = severity === "off" || severity === 0;
      rules[`${name}--monoatlas-error`] = [disabled ? "off" : "error", ...options];
      rules[`${name}--monoatlas-warning`] = [disabled ? "off" : "warn", ...options];
    }
    return { ...entry, rules };
  });
}

function addRuleOverrides(config: Linter.Config[], ruleControls: Controls, ruleBindings: Bindings) {
  const configuredRuleNames = collectConfiguredRuleNames(config);
  const overrides: Linter.Config[] = [];

  for (const ruleId of Object.keys(ruleControls)) {
    const control = getRuleControl(ruleControls, ruleId);
    if (!control.enabled || control.exceptions.length === 0) continue;

    const ruleNames = ruleBindings.get(ruleId) ?? [];
    // boundaries/dependencies is controlled inside the wrapper because one
    // invocation contains policies belonging to many independent rule codes.
    const effectiveRuleNames = [...ruleNames].filter(
      (ruleName) =>
        configuredRuleNames.has(ruleName) &&
        ruleName !== CONTROLLED_BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_WARNING_RULE_NAME &&
        ruleName !== BOUNDARIES_RULE_NAME,
    );

    for (const ruleName of effectiveRuleNames) {
      overrides.push({
        files: [...control.exceptions],
        rules: { [ruleName]: "off" },
      });
    }
  }

  return overrides.length > 0 ? [...config, ...overrides] : config;
}

function eslintSeverity(severity: "warning" | "error" | "info") {
  if (severity === "info" || severity === "warning") return "warn";
  return severity;
}

function applyConfiguredSeverities(config: Linter.Config[], ruleControls: Controls, ruleBindings: Bindings) {
  const configuredRuleNames = collectConfiguredRuleNames(config);
  const severities = new Map<string, "error" | "warn">();
  for (const ruleId of Object.keys(ruleControls)) {
    const control = getRuleControl(ruleControls, ruleId);
    if (!control.enabled || control.severity === null) continue;
    const ruleNames = ruleBindings.get(ruleId) ?? [];
    for (const ruleName of ruleNames) {
      if (
        configuredRuleNames.has(ruleName) &&
        ruleName !== BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_WARNING_RULE_NAME
      ) {
        severities.set(ruleName, eslintSeverity(control.severity));
      }
    }
  }

  if (severities.size === 0) return config;
  return config.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = { ...entry.rules };
    for (const [ruleName, severity] of severities) {
      if (!Object.hasOwn(rules, ruleName)) continue;
      const current = rules[ruleName];
      rules[ruleName] = Array.isArray(current)
        ? [severity, ...current.slice(1)]
        : severity;
    }
    return { ...entry, rules };
  });
}

export function applyRuleControls(
  config: Linter.Config[],
  ruleControls: Controls,
  registry: unknown,
  repositoryRoot: string,
  extensionBindings: Bindings = new Map(),
): Linter.Config[] {
  const withControlledBoundaries = upstreamSeverityConfig(removeUndefinedRuleEntries(
    controlledBoundariesConfig(config, { ruleControls, repositoryRoot, registry }),
  ));
  const configuredRuleNames = collectConfiguredRuleNames(
    withControlledBoundaries,
  );
  const ruleBindings = mergeRuleBindings(
    addRuleBindingAliases(collectRuleBindings(registry), configuredRuleNames),
    extensionBindings,
  );

  validateRuleControlIds(ruleControls, configuredRuleNames, ruleBindings);

  // These adapters identify the public requirement before reporting or fixing.
  // Changing their shared ESLint switch would also change sibling requirements.
  const adaptedRules = new Set(withControlledBoundaries.flatMap((entry) =>
    Object.entries(entry.plugins ?? {}).flatMap(([namespace, plugin]) =>
      Object.entries(plugin.rules ?? {}).filter(([, rule]) => (rule.meta as { monoatlasControls?: boolean } | undefined)?.monoatlasControls === true)
        .map(([name]) => `${namespace}/${name}`))));
  const executorBindings = new Map([...ruleBindings].map(([code, names]) =>
    [code, new Set([...names].filter((name) => !adaptedRules.has(name)))]));

  const disabledRuleNames = new Set<string>();
  for (const ruleId of Object.keys(ruleControls)) {
    const control = getRuleControl(ruleControls, ruleId);
    if (control.enabled) continue;
    const ruleNames = executorBindings.get(ruleId) ?? [];
    for (const ruleName of ruleNames) {
      if (
        ruleName === BOUNDARIES_RULE_NAME ||
        ruleName === CONTROLLED_BOUNDARIES_RULE_NAME ||
        ruleName === CONTROLLED_BOUNDARIES_WARNING_RULE_NAME
      )
        continue;
      disabledRuleNames.add(ruleName);
    }
  }

  const severityConfig = applyConfiguredSeverities(
    withControlledBoundaries,
    ruleControls,
    executorBindings,
  );
  const disabledConfig = severityConfig.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = { ...entry.rules };
    for (const ruleName of disabledRuleNames) {
      if (Object.hasOwn(rules, ruleName)) rules[ruleName] = "off";
    }
    return { ...entry, rules };
  });

  return addRuleOverrides(
    disabledConfig,
    ruleControls,
    executorBindings,
  );
}
