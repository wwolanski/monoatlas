import { lintToolForRuleExecutor } from "#src/features/architecture/domain/lint-executor.js";
import { matchesPathGlob } from "#src/features/architecture/domain/path-glob.js";

/** A globally ignored directory excludes descendants as well as exact matches. */
export function isIgnoredPath(relative, ignores = []) {
  const parts = relative.split("/");
  return parts.some((_, index) => {
    const ancestor = parts.slice(0, index + 1).join("/");
    const probe = `${ancestor}/__monoatlas_ignore_probe__`;
    return ignores.some((pattern) => matchesPathGlob(ancestor, pattern) || matchesPathGlob(probe, pattern));
  });
}

const pathExecutors = new Set([
  "reference-structure", "style-policy", "file-lines", "test-only-public-export",
  "client-test-layout", "client-test-required-files", "client-test-tooling",
  "repository-symlink", "library-dependencies", "server-architecture",
]);
/** A global ignore does not establish exclusion from a TypeScript project. */
export function ignoredPathRuleIds(definitions) {
  return definitions.filter((definition) => definition.executors.length > 0 &&
    definition.executors.every((executor) => lintToolForRuleExecutor(executor) !== null ||
      executor.provider === "knip" || executor.integration === "native" && pathExecutors.has(executor.rule)))
    .map((definition) => definition.code);
}
