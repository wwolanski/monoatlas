import fs from "node:fs";

import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

import { lintMessageRegistry } from "#src/domain/rules/registry/message-registry.js";
import { normalizeRuleControls } from "#src/domain/rules/rule-controls.js";
import { applyRuleControls } from "#src/infrastructure/eslint/eslint-rule-controls.js";
import { lintOwnerFiles } from "#src/infrastructure/eslint/oxlint-runner.js";

function createConfig({ root, patterns, typedPatterns, ignored, environment, ruleControls }) {
  const tsCompatibilityRules = Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules)
    .filter(([, value]) => value === "off"));
  const overrideConfig = [
    js.configs.recommended,
    ...(typedPatterns.length ? [{
      files: typedPatterns,
      languageOptions: { parser: tseslint.parser, parserOptions: { ecmaVersion: "latest", sourceType: "module" } },
      rules: { ...tsCompatibilityRules, "no-unused-vars": "off", "no-debugger": "error", "no-constant-condition": "error" },
    }] : []),
    ...(patterns.length ? [{ files: patterns, languageOptions: { globals: environment === "client" ? globals.browser : globals.node } }] : []),
    ...(ignored.length ? [{ ignores: ignored }] : []),
  ];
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
