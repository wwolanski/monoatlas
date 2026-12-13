import path from "node:path";

import {
  isRuleEnabled as evaluateRuleEnabled,
  isRuleExcepted as evaluateRuleExcepted,
} from "#src/features/rules/controls.js";

/** Convert host filesystem filenames before applying repository-relative policy. */
export function repositoryRelativeRulePath(filePath: string, root?: string, pathImplementation?: typeof path): string;
export function repositoryRelativeRulePath(filePath: string | undefined, root?: string, pathImplementation?: typeof path): string | undefined;
export function repositoryRelativeRulePath(filePath: string | undefined, root?: string, pathImplementation = path): string | undefined {
  if (typeof filePath !== "string" || filePath.trim() === "") return filePath;
  const source = filePath.trim().replaceAll("\\", "/");
  if (!path.posix.isAbsolute(source) && !/^[A-Za-z]:\//.test(source)) return source;
  const absolute = pathImplementation.resolve(source);
  const base = pathImplementation.resolve(root ?? process.cwd());
  return pathImplementation.relative(base, absolute).replaceAll(pathImplementation.sep, "/");
}

/** Match controls with the caller's repository or working directory.
 */
export function isRuleEnabled(ruleControls: unknown, ruleId: string, filePath?: string, { root }: { root?: string } = {}): boolean {
  return evaluateRuleEnabled(ruleControls, ruleId, repositoryRelativeRulePath(filePath, root));
}

/** Match exceptions with the caller's repository or working directory.
 */
export function isRuleExcepted(ruleControls: unknown, ruleId: string, filePath?: string, { root }: { root?: string } = {}): boolean {
  return evaluateRuleExcepted(ruleControls, ruleId, repositoryRelativeRulePath(filePath, root));
}
