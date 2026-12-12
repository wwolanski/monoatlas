import { normalizePath } from "#src/features/configuration/domain/paths.js";
import {
  collectRuleDefinitions,
  validateRuleRegistry,
} from "#src/features/rules/domain/registry/inspect-rule.js";

const EXTENSION_KEYS = new Set([
  "name",
  "registry",
  "rules",
  "checks",
  "extendConfig",
]);

const DEFAULT_RULE_FILES = Object.freeze(["**/*.{js,jsx,ts,tsx}"]);
const VALID_SEVERITIES = new Set(["off", "warn", "error", 0, 1, 2]);

export const GENERATED_NOOP_EXTENSION_SOURCE = `// This default extension intentionally has no MonoAtlas import. It lets
// matlas init and matlas check work from a monorepo root even when
// the CLI package is installed in a nested workspace such as client/.
export default {
  name: "repository-custom-rules",
  rules: {},
  checks: [],
};

`;

function extensionError(message) {
  return new TypeError(`MonoAtlas extension.rules: ${message}`);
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
  let oxlintModule;
  if (descriptor.oxlintModule !== undefined) {
    const authored = descriptor.oxlintModule;
    if (typeof authored !== "string" || authored !== authored.trim() || authored.includes("\\") ||
        !/\.[cm]?js$/u.test(authored) || /^(?:\/|[A-Za-z]:)/u.test(authored)) {
      throw extensionError(`rules.${ruleName}.oxlintModule must name a repository-relative JavaScript module`);
    }
    oxlintModule = normalizePath(authored);
    if (oxlintModule.startsWith("../") || oxlintModule === ".monoatlas/index.js") {
      throw extensionError(`rules.${ruleName}.oxlintModule must point to a standalone rule module in the repository`);
    }
  }

  return Object.freeze({
    ruleId: ruleId.trim(),
    rule,
    files: normalizeFiles(descriptor.files, ruleName),
    severity,
    options: [...options],
    ...(oxlintModule ? { oxlintModule } : {}),
  });
}

function validateChecks(checks) {
  if (!Array.isArray(checks)) {
    throw new TypeError("MonoAtlas extension.checks must be an array.");
  }
  const names = new Set();
  for (const [index, check] of checks.entries()) {
    if (!isRecord(check)) {
      throw new TypeError(`MonoAtlas extension.checks[${index}] must be an object.`);
    }
    if (typeof check.name !== "string" || check.name.trim() === "") {
      throw new TypeError(`MonoAtlas extension.checks[${index}].name must be a non-empty string.`);
    }
    if (typeof check.ruleId !== "string" || check.ruleId.trim() === "") {
      throw new TypeError(`MonoAtlas extension.checks[${index}].ruleId must be a non-empty string.`);
    }
    if (typeof check.run !== "function") {
      throw new TypeError(`MonoAtlas extension.checks[${index}].run must be a function.`);
    }
    if (names.has(check.name)) {
      throw new TypeError(`MonoAtlas extension check name "${check.name}" must be unique.`);
    }
    names.add(check.name);
  }
  return checks;
}

function validateExecutableMetadata(registry, rules, checks) {
  validateRuleRegistry(registry);
  const definitions = new Map(
    collectRuleDefinitions(registry).map(({ definition }) => [definition.code, definition]),
  );
  const executableIds = [
    ...Object.values(rules).map(({ ruleId }) => ruleId),
    ...checks.map(({ ruleId }) => ruleId),
  ];
  for (const ruleId of executableIds) {
    if (!definitions.has(ruleId)) {
      throw new TypeError(
        `MonoAtlas extension rule "${ruleId}" must have a defineMessage() entry in extension.registry`,
      );
    }
  }
  const executables = [
    ...Object.entries(rules).map(([name, { ruleId }]) => ({ ruleId, integration: "custom-eslint-rule", rule: `monoatlas-custom/${name}` })),
    ...checks.map(({ name, ruleId }) => ({ ruleId, integration: "repository-check", rule: name })),
  ];
  for (const executable of executables) {
    const { ruleId, integration, rule } = executable;
    if (!definitions.get(ruleId).executors.some((executor) => executor.integration === integration && executor.rule === rule)) {
      throw new TypeError(`MonoAtlas extension rule "${ruleId}" must declare executor ${integration} "${rule}" in extension.registry.`);
    }
    for (const [otherId, definition] of definitions) {
      if (otherId !== ruleId && definition.executors.some((executor) => executor.integration === integration && executor.rule === rule)) {
        throw new TypeError(`MonoAtlas extension executor "${rule}" identifies "${ruleId}" but is also declared by "${otherId}". Give each executable one public requirement ID.`);
      }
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
    throw new TypeError("MonoAtlas extension must be an object.");
  }
  for (const key of Object.keys(extension)) {
    if (!EXTENSION_KEYS.has(key)) {
      throw new TypeError(`Unknown MonoAtlas extension key: ${key}`);
    }
  }
  if (
    extension.extendConfig !== undefined &&
    typeof extension.extendConfig !== "function"
  ) {
    throw new TypeError("MonoAtlas extension.extendConfig must be a function.");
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
