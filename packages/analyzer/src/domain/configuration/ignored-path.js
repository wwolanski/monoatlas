import { minimatch } from "minimatch";

/** A globally ignored directory excludes descendants as well as exact matches. */
export function isIgnoredPath(relative, ignores = []) {
  const parts = relative.split("/");
  return parts.some((_, index) => ignores.some((pattern) => {
    const ancestor = parts.slice(0, index + 1).join("/");
    return minimatch(ancestor, pattern, { dot: true }) ||
      minimatch(`${ancestor}/__repoatlas_ignore_probe__`, pattern, { dot: true });
  }));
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
