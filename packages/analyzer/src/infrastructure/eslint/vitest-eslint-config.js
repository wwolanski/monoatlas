import vitest from "@vitest/eslint-plugin";
import { resolveClientTesting, resolvePackageTesting } from "#src/domain/architecture/client-testing.js";

/** Apply Vitest's recommended rules only to explicit client test files. */
export function createVitestEslintConfigs({ paths = {}, testing = {} } = {}) {
  const client = testing.client;
  const plans = [...(client ? [resolveClientTesting(paths, client)] : []),
    ...(testing.packages ?? []).map((entry) => resolvePackageTesting(paths, entry))];
  return plans.map((resolved) => ({
    ...vitest.configs.recommended,
    name: `repoatlas/vitest/${resolved.root}`,
    files: resolved.include,
    ignores: resolved.exclude,
  }));
}

export { vitest as vitestEslintPlugin };
