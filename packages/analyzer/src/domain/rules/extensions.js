import {
  collectRuleDefinitions,
  validateRuleRegistry,
} from "#src/domain/rules/registry/inspect-rule.js";

const EXTENSION_KEYS = new Set([
  "name",
  "registry",
  "rules",
  "checks",
  "extendConfig",
]);

const DEFAULT_RULE_FILES = Object.freeze(["**/*.{js,jsx,ts,tsx}"]);
const VALID_SEVERITIES = new Set(["off", "warn", "error", 0, 1, 2]);

function extensionError(message) {
  return new TypeError(`RepoAtlas extension.rules: ${message}`);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeFiles(value, ruleName) {
  if (value === undefined) return [...DEFAULT_RULE_FILES];
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((pattern) => typeof pattern !== "string" || pattern.trim() === "")
  ) {
    throw extensionError(
      `rules.${ruleName}.files must be a non-empty array of strings`,
    );
  }
  return [...value];
}

function normalizeRuleDescriptor(ruleName, descriptor) {
  if (!isRecord(descriptor)) {
    throw extensionError(`rules.${ruleName} must be a descriptor object`);
  }
  if (ruleName.trim() === "" || ruleName.includes("/")) {
    throw extensionError(
      `rules key "${ruleName}" must be a non-empty local name without "/"`,
    );
  }

  const { ruleId, rule } = descriptor;
  if (typeof ruleId !== "string" || ruleId.trim() === "") {
    throw extensionError(`rules.${ruleName}.ruleId must be a non-empty string`);
  }
  if (!isRecord(rule) || typeof rule.create !== "function") {
    throw extensionError(
      `rules.${ruleName}.rule must be an ESLint rule object with create(context)`,
    );
  }

  const severity = descriptor.severity ?? "error";
  if (!VALID_SEVERITIES.has(severity)) {
    throw extensionError(
      `rules.${ruleName}.severity must be "off", "warn", "error", 0, 1, or 2`,
    );
  }

  const options = descriptor.options ?? [];
  if (!Array.isArray(options)) {
    throw extensionError(`rules.${ruleName}.options must be an array`);
  }

  return Object.freeze({
    ruleId: ruleId.trim(),
    rule,
    files: normalizeFiles(descriptor.files, ruleName),
    severity,
    options: [...options],
  });
}

function validateChecks(checks) {
  if (!Array.isArray(checks)) {
    throw new TypeError("RepoAtlas extension.checks must be an array.");
  }
  const names = new Set();
  for (const [index, check] of checks.entries()) {
    if (!isRecord(check)) {
      throw new TypeError(`RepoAtlas extension.checks[${index}] must be an object.`);
    }
    if (typeof check.name !== "string" || check.name.trim() === "") {
      throw new TypeError(`RepoAtlas extension.checks[${index}].name must be a non-empty string.`);
    }
    if (typeof check.ruleId !== "string" || check.ruleId.trim() === "") {
      throw new TypeError(`RepoAtlas extension.checks[${index}].ruleId must be a non-empty string.`);
    }
    if (typeof check.run !== "function") {
      throw new TypeError(`RepoAtlas extension.checks[${index}].run must be a function.`);
    }
    if (names.has(check.name)) {
      throw new TypeError(`RepoAtlas extension check name "${check.name}" must be unique.`);
    }
    names.add(check.name);
  }
  return checks;
}

function validateExecutableMetadata(registry, rules, checks) {
  validateRuleRegistry(registry);
  const ruleIds = new Set(
    collectRuleDefinitions(registry).map(({ definition }) => definition.code),
  );
  const executableIds = [
    ...Object.values(rules).map(({ ruleId }) => ruleId),
    ...checks.map(({ ruleId }) => ruleId),
  ];
  for (const ruleId of executableIds) {
    if (!ruleIds.has(ruleId)) {
      throw new TypeError(
        `RepoAtlas extension rule "${ruleId}" must have a defineMessage() entry in extension.registry`,
      );
    }
  }
}

export function normalizeExtensionRules(rules = {}) {
  if (!isRecord(rules)) {
    throw extensionError("must be a mapping of local names to descriptors");
  }

  const normalized = {};
  const ruleIds = new Map();
  for (const [ruleName, descriptor] of Object.entries(rules)) {
    const normalizedDescriptor = normalizeRuleDescriptor(ruleName, descriptor);
    const previousName = ruleIds.get(normalizedDescriptor.ruleId);
    if (previousName) {
      throw extensionError(
        `duplicate ruleId "${normalizedDescriptor.ruleId}" in rules.${previousName} and rules.${ruleName}`,
      );
    }
    ruleIds.set(normalizedDescriptor.ruleId, ruleName);
    normalized[ruleName] = normalizedDescriptor;
  }
  return Object.freeze(normalized);
}

export function defineRepoExtension(extension = {}) {
  if (!extension || typeof extension !== "object" || Array.isArray(extension)) {
    throw new TypeError("RepoAtlas extension must be an object.");
  }
  for (const key of Object.keys(extension)) {
    if (!EXTENSION_KEYS.has(key)) {
      throw new TypeError(`Unknown RepoAtlas extension key: ${key}`);
    }
  }
  if (
    extension.extendConfig !== undefined &&
    typeof extension.extendConfig !== "function"
  ) {
    throw new TypeError("RepoAtlas extension.extendConfig must be a function.");
  }
  const checks = validateChecks(extension.checks ?? []);
  const rules = normalizeExtensionRules(extension.rules ?? {});
  const registry = extension.registry ?? {};
  validateExecutableMetadata(registry, rules, checks);
  return Object.freeze({
    name: extension.name ?? "repository-custom-rules",
    registry,
    rules,
    checks,
    extendConfig: extension.extendConfig,
  });
}
