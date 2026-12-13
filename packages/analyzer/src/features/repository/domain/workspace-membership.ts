import { minimatch } from "minimatch";

export function matchesWorkspace(root: string, patterns: readonly string[]): boolean {
  return patterns.some((pattern) => !pattern.startsWith("!") && minimatch(root, pattern)) &&
    !patterns.some((pattern) => pattern.startsWith("!") && minimatch(root, pattern.slice(1)));
}
