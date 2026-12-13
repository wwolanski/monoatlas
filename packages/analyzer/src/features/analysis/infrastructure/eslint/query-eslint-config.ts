import queryEslintPlugin from "@tanstack/eslint-plugin-query";

import type { Linter } from "eslint";

const QUERY_RULE_PREFIX = "@tanstack/query/";
const NO_VOID_QUERY_FN = `${QUERY_RULE_PREFIX}no-void-query-fn`;

function normalizePattern(pattern: unknown, field: string, index: number): string | string[] {
  if (typeof pattern === "string" && pattern.trim() !== "") {
    return pattern.trim();
  }
  if (
    Array.isArray(pattern) &&
    pattern.length > 0 &&
    pattern.every((part) => typeof part === "string" && part.trim() !== "")
  ) {
    return pattern.map((part: string) => part.trim());
  }
  throw new TypeError(
    `TanStack Query ESLint ${field}[${index}] must be a non-empty glob or a non-empty AND list of globs.`,
  );
}

function normalizeFiles(files: unknown, field: string) {
  if (files === undefined) return [];
  if (!Array.isArray(files)) {
    throw new TypeError(`TanStack Query ESLint ${field} must be an array of globs.`);
  }
  return files.map((pattern, index) => normalizePattern(pattern, field, index));
}

/**
 * Configure TanStack Query's recommended rules for resolved integration paths.
 * no-void-query-fn needs TypeScript parser services, so it is only enabled for
 * files that also match the caller's typed manifest patterns.
 */
export function createQueryEslintConfigs({ files, typedFiles }: { files?: (string | string[])[]; typedFiles?: (string | string[])[] } = {}): Linter.Config[] {
  const queryFiles = normalizeFiles(files, "files");
  if (queryFiles.length === 0) return [];

  const typedQueryFiles = normalizeFiles(typedFiles, "typedFiles");
  // The strict-only prefer-query-options rule is intentionally omitted. It is
  // an optional convention, while MonoAtlas keeps query-core data adapters in
  // Infrastructure and React Query bindings in Composition.
  const recommended = queryEslintPlugin.configs["flat/recommended"][0];
  const recommendedRules: Linter.RulesRecord = { ...recommended.rules };
  delete recommendedRules[NO_VOID_QUERY_FN];

  const configs: Linter.Config[] = [
    {
      ...recommended,
      name: "monoatlas/tanstack-query/recommended",
      files: queryFiles,
      rules: recommendedRules,
    },
  ];

  if (typedQueryFiles.length > 0) {
    configs.push({
      name: "monoatlas/tanstack-query/typescript",
      files: typedQueryFiles,
      plugins: recommended.plugins,
      rules: { [NO_VOID_QUERY_FN]: "error" },
    });
  }

  return configs;
}
