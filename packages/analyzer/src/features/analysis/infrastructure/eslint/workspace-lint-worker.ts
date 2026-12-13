import fs from "node:fs";

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

import type { ExecutionRecord } from "#src/features/analysis/domain/execution-evidence.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { noRelativeInternalImportsConfig } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import type { FileResult } from "#src/features/analysis/infrastructure/eslint/lint-diagnostics.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/eslint/oxlint-runner.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";



interface WorkerInput {
  root: string;
  patterns: string[];
  typedPatterns: string[];
  ignored: string[];
  environment: string;
  ruleControls: Record<string, unknown>;
  importAlias?: string | null;
  importSourceFiles?: string | null;
  importSettings?: object | null;
}
function createConfig({ root, patterns, typedPatterns, ignored, environment, ruleControls,
  importAlias = null, importSourceFiles = null, importSettings = null }: WorkerInput) {
  const tsCompatibilityRules = Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules ?? {})
    .filter(([, value]) => value === "off"));
  const overrideConfig: object[] = [
    js.configs.recommended,
    ...(typedPatterns.length ? [{
      files: typedPatterns,
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaVersion: "latest", sourceType: "module" } },
      rules: { ...tsCompatibilityRules, "no-unused-vars": "off", "no-debugger": "error", "no-constant-condition": "error",
        "no-restricted-syntax": doubleAssertionRule },
    }] : []),
    ...(patterns.length ? [{ files: patterns, languageOptions: { globals: environment === "client" ? globals.browser : globals.node } }] : []),
    ...(ignored.length ? [{ ignores: ignored }] : []),
  ];
  if (typeof importAlias === "string" && typeof importSourceFiles === "string") {
    const aliasConfig = noRelativeInternalImportsConfig({
      alias: importAlias,
      sourceFiles: importSourceFiles,
      ruleControls,
    });
    overrideConfig.push({
      ...aliasConfig,
      settings: { monoatlas: { ...(importSettings ?? {}), root, repositoryRoot: root,
        alias: importAlias, resolverContext: createResolverContext() } },
    });
  }
  return applyRuleControls(overrideConfig, normalizeRuleControls(ruleControls), lintMessageRegistry, root);
}

const root = process.cwd();
const { files, fix, eslintOnly, timeoutMs, ...inputs } = JSON.parse(fs.readFileSync(0, "utf8")) as Omit<WorkerInput, "root"> & { files: string[]; fix?: boolean; eslintOnly?: boolean; timeoutMs?: number };
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
const { results, execution, errors }: { results: FileResult[]; execution: ExecutionRecord[]; errors: string[] } = await lintOwnerFiles({
  root, files, fix, eslintOnly, timeoutMs, signal: controller.signal, registry: lintMessageRegistry,
  config: createConfig({ root, ...inputs }),
});
process.stdout.write(JSON.stringify({
  execution, errors,
  results: results.map(({ filePath, messages, suppressedMessages }) => ({
    filePath, messages, suppressedMessages,
    ignored: messages.some(({ ruleId, message }) => ruleId === null && /file (?:was )?ignored/iu.test(message)),
  })),
}));
