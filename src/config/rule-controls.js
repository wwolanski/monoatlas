import path from "node:path";

import { minimatch } from "minimatch";

const CONTROL_KEYS = new Set(["enabled", "exceptions"]);
const DEFAULT_CONTROL = Object.freeze({ enabled: true, exceptions: [] });

function controlsError(message) {
  return new TypeError(`rules: ${message}`);
}

function isMapping(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeExceptionPattern(pattern, index, ruleId) {
  if (typeof pattern !== "string" || pattern.trim() === "") {
    throw controlsError(
      `rules.${ruleId}.exceptions[${index}] must be a non-empty string`,
    );
  }

  const source = pattern.trim().replaceAll("\\", "/");
  if (source.startsWith("!")) {
    throw controlsError(
      `rules.${ruleId}.exceptions[${index}] must not be a negated glob`,
    );
  }

  if (
    source.startsWith("/") ||
    /^[A-Za-z]:\//.test(source) ||
    source.startsWith("//")
  ) {
    throw controlsError(
      `rules.${ruleId}.exceptions[${index}] must be relative to the repository root`,
    );
  }

  const normalized = path.posix.normalize(source);
  if (normalized.startsWith("!")) {
    throw controlsError(
      `rules.${ruleId}.exceptions[${index}] must not be a negated glob`,
    );
  }
  if (normalized === ".." || normalized.startsWith("../")) {
    throw controlsError(
      `rules.${ruleId}.exceptions[${index}] must not escape the repository root`,
    );
  }

  return normalized.replace(/^\.\//, "");
}

function normalizeRuleControl(value, ruleId) {
  if (typeof value === "boolean") {
    return { enabled: value, exceptions: [] };
  }
  if (!isMapping(value)) {
    throw controlsError(
      `rules.${ruleId} must be a boolean or a mapping with enabled/exceptions`,
    );
  }

  for (const key of Object.keys(value)) {
    if (!CONTROL_KEYS.has(key)) {
      throw controlsError(`rules.${ruleId} has unknown key "${key}"`);
    }
  }

  const enabled = value.enabled ?? true;
  if (typeof enabled !== "boolean") {
    throw controlsError(`rules.${ruleId}.enabled must be a boolean`);
  }

  const exceptions = value.exceptions ?? [];
  if (!Array.isArray(exceptions)) {
    throw controlsError(`rules.${ruleId}.exceptions must be an array`);
  }

  const normalizedExceptions = [];
  for (let index = 0; index < exceptions.length; index += 1) {
    const pattern = normalizeExceptionPattern(exceptions[index], index, ruleId);
    if (!normalizedExceptions.includes(pattern)) {
      normalizedExceptions.push(pattern);
    }
  }

  return { enabled, exceptions: normalizedExceptions };
}

function asRulesMapping(value) {
  if (value === undefined) return {};
  if (!isMapping(value)) {
    throw controlsError("must be a mapping of rule IDs to controls");
  }
  return value;
}

/**
 * Validate and canonicalize the `rules` section from config.yaml.
 *
 * A missing rule entry intentionally has no materialized key: consumers can
 * use getRuleControl() to obtain the implicit `{ enabled: true, exceptions: [] }`.
 */
export function normalizeRuleControls(value = {}) {
  const rules = asRulesMapping(value);
  const normalized = {};
  for (const [ruleId, control] of Object.entries(rules)) {
    normalized[ruleId] = normalizeRuleControl(control, ruleId);
  }
  return normalized;
}

/** Return the explicit control or the default control for an unlisted rule. */
export function getRuleControl(ruleControls, ruleId) {
  const rules = asRulesMapping(ruleControls);
  if (!Object.hasOwn(rules, ruleId)) {
    return { enabled: DEFAULT_CONTROL.enabled, exceptions: [] };
  }
  return normalizeRuleControl(rules[ruleId], ruleId);
}

function normalizePathForMatching(filePath, root) {
  if (typeof filePath !== "string" || filePath.trim() === "") return null;

  const source = filePath.trim().replaceAll("\\", "/");
  if (path.posix.isAbsolute(source) || /^[A-Za-z]:\//.test(source)) {
    const absolute = path.resolve(source);
    const base = path.resolve(root ?? process.cwd());
    return path.relative(base, absolute).replaceAll(path.sep, "/");
  }

  return path.posix.normalize(source).replace(/^\.\//, "");
}

/**
 * Check whether a repository-relative path matches one of the exception globs.
 * Absolute paths are made relative to `root`; relative paths are already
 * interpreted from the repository root.
 */
export function pathMatchesExceptions(filePath, exceptions, { root } = {}) {
  if (!Array.isArray(exceptions)) {
    throw controlsError("exceptions must be an array");
  }
  const normalizedPath = normalizePathForMatching(filePath, root);
  if (!normalizedPath) return false;

  const normalizedExceptions = exceptions.map((pattern, index) =>
    normalizeExceptionPattern(pattern, index, "<path>"),
  );
  return normalizedExceptions.some((pattern) =>
    minimatch(normalizedPath, pattern, { dot: true, matchBase: false }),
  );
}

/** Return true when this rule is disabled for the given file. */
export function isRuleEnabled(ruleControls, ruleId, filePath, options) {
  const control = getRuleControl(ruleControls, ruleId);
  if (!control.enabled) return false;
  if (filePath === undefined) return true;
  return !pathMatchesExceptions(filePath, control.exceptions, options);
}

/** Return true when this file is explicitly excepted for this rule. */
export function isRuleExcepted(ruleControls, ruleId, filePath, options) {
  return pathMatchesExceptions(
    filePath,
    getRuleControl(ruleControls, ruleId).exceptions,
    options,
  );
}
