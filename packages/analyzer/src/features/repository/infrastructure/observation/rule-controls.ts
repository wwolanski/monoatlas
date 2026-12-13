import path from "node:path";

import {
  isRuleEnabled as evaluateRuleEnabled,
  isRuleExcepted as evaluateRuleExcepted,
} from "#src/features/rules/controls.js";

/** Convert host filesystem filenames before applying repository-relative policy. */
export function createRepositoryRelativeRulePath(paths: typeof path): {
  (filePath: string, root?: string, pathImplementation?: typeof path): string;
  (filePath: string | undefined, root?: string, pathImplementation?: typeof path): string | undefined;
} {
  function repositoryRelativeRulePath(filePath: string, root?: string, pathImplementation?: typeof path): string;
  function repositoryRelativeRulePath(filePath: string | undefined, root?: string, pathImplementation?: typeof path): string | undefined;
  function repositoryRelativeRulePath(filePath: string | undefined, root?: string, pathImplementation = paths): string | undefined {
    if (typeof filePath !== "string" || filePath.trim() === "") return filePath;
    const source = filePath.trim().replaceAll("\\", "/");
    if (!paths.posix.isAbsolute(source) && !/^[A-Za-z]:\//.test(source)) return source;
    const absolute = pathImplementation.resolve(source);
    const base = pathImplementation.resolve(root ?? process.cwd());
    return pathImplementation.relative(base, absolute).replaceAll(pathImplementation.sep, "/");
  }
  return repositoryRelativeRulePath;
}

const repositoryRelativeRulePath = createRepositoryRelativeRulePath(path);

/** Match controls with the caller's repository or working directory.
 */
export function isRuleEnabledWith(useRepositoryRelativeRulePath: typeof repositoryRelativeRulePath, ruleControls: unknown, ruleId: string, filePath?: string, { root }: { root?: string } = {}): boolean {
  return evaluateRuleEnabled(ruleControls, ruleId, useRepositoryRelativeRulePath(filePath, root));
}

export const isRuleEnabled = isRuleEnabledWith.bind(undefined, repositoryRelativeRulePath);

/** Match exceptions with the caller's repository or working directory.
 */
export function isRuleExceptedWith(useRepositoryRelativeRulePath: typeof repositoryRelativeRulePath, ruleControls: unknown, ruleId: string, filePath?: string, { root }: { root?: string } = {}): boolean {
  return evaluateRuleExcepted(ruleControls, ruleId, useRepositoryRelativeRulePath(filePath, root));
}
