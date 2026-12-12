import fs from "node:fs";

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

import { doubleAssertionRule } from "#src/features/analysis/infrastructure/adapters/out/eslint/double-assertion-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/adapters/out/eslint/eslint-rule-controls.js";
import { noRelativeInternalImportsConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/eslint-rule-options.js";
import { lintOwnerFiles } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-runner.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

function createConfig({ root, patterns, typedPatterns, ignored, environment, ruleControls,
  importAlias = null, importSourceFiles = null, importSettings = null }) {
  const tsCompatibilityRules = Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules)
    .filter(([, value]) => value === "off"));
  const overrideConfig = [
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
const { files, fix, eslintOnly, timeoutMs, ...inputs } = JSON.parse(fs.readFileSync(0, "utf8"));
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
const { results, execution, errors } = await lintOwnerFiles({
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
