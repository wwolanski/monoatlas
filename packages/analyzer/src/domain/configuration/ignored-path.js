import { matchesPathGlob } from "#src/domain/configuration/path-glob.js";

/** A globally ignored directory excludes descendants as well as exact matches. */
export function isIgnoredPath(relative, ignores = []) {
  const parts = relative.split("/");
  return parts.some((_, index) => {
    const ancestor = parts.slice(0, index + 1).join("/");
    const probe = `${ancestor}/__repoatlas_ignore_probe__`;
    return ignores.some((pattern) => matchesPathGlob(ancestor, pattern) || matchesPathGlob(probe, pattern));
  });
}

const pathExecutors = new Set([
  "reference-structure", "style-policy", "file-lines", "test-only-public-export",
  "client-test-layout", "client-test-required-files", "client-test-tooling",
  "repository-symlink", "library-dependencies", "server-architecture",
]);
const eslintIntegrations = new Set(["custom-eslint-rule", "eslint-plugin", "core-rule"]);

/** A global ignore does not establish exclusion from a TypeScript project. */
export function ignoredPathRuleIds(definitions) {
  return definitions.filter((definition) => definition.executors.length > 0 &&
    definition.executors.every((executor) => eslintIntegrations.has(executor.integration) ||
      executor.provider === "knip" || executor.integration === "native" && pathExecutors.has(executor.rule)))
    .map((definition) => definition.code);
}
