import path from "node:path";

import {
  isRuleEnabled as evaluateRuleEnabled,
  isRuleExcepted as evaluateRuleExcepted,
} from "#src/features/rules/controls.js";

/** Convert host filesystem filenames before applying repository-relative policy. */
export function repositoryRelativeRulePath(filePath, root, pathImplementation = path) {
  if (typeof filePath !== "string" || filePath.trim() === "") return filePath;
  const source = filePath.trim().replaceAll("\\", "/");
  if (!path.posix.isAbsolute(source) && !/^[A-Za-z]:\//.test(source)) return source;
  const absolute = pathImplementation.resolve(source);
  const base = pathImplementation.resolve(root ?? process.cwd());
  return pathImplementation.relative(base, absolute).replaceAll(pathImplementation.sep, "/");
}

/** Match controls with the caller's repository or working directory.
 * @param {object} ruleControls
 * @param {string} ruleId
 * @param {string} [filePath]
 * @param {{ root?: string }} [options]
 */
export function isRuleEnabled(ruleControls, ruleId, filePath, { root } = {}) {
  return evaluateRuleEnabled(ruleControls, ruleId, repositoryRelativeRulePath(filePath, root));
}

/** Match exceptions with the caller's repository or working directory.
 * @param {object} ruleControls
 * @param {string} ruleId
 * @param {string} [filePath]
 * @param {{ root?: string }} [options]
 */
export function isRuleExcepted(ruleControls, ruleId, filePath, { root } = {}) {
  return evaluateRuleExcepted(ruleControls, ruleId, repositoryRelativeRulePath(filePath, root));
}
