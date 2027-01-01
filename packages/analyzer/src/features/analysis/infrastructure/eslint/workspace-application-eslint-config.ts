import tseslint from "typescript-eslint";

import { createCommonTypeScriptConfig } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import { explicitExtensionOptions } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createPortableEslintConfigs } from "#src/features/analysis/infrastructure/eslint/portable-eslint-config.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import { extensionExecutor, moduleEntryRules, moduleSourceRules, productionTypeRules } from "#src/features/architecture/contracts.js";
import type { RepositoryModel } from "#src/features/architecture/index.js";

export function workspaceApplicationConfigs({ typedPatterns, application, project, root, ruleControls, patterns, sourceRoot,
  importSourceFiles, ignored, respectGitignore }: {
  typedPatterns: string[]; application?: RepositoryModel["applications"][number]; project: string | null; root: string;
  ruleControls: Record<string, unknown>; patterns: string[]; sourceRoot: string | null; importSourceFiles: string | null;
  ignored: string[]; respectGitignore?: boolean;
}): object[] {
  const configs: object[] = [];
  if (typedPatterns.length) {
    if (application && project) configs.push(...createCommonTypeScriptConfig({ files: typedPatterns, root, project, ruleControls }).config);
    else configs.push({ files: typedPatterns, languageOptions: { parser: tseslint.parser },
      rules: { ...Object.fromEntries(Object.entries(tseslint.configs.eslintRecommended.rules ?? {})
        .filter(([, value]) => value === "off")), "no-unused-vars": "off" } });
    configs.push({ files: typedPatterns, rules: { "no-restricted-syntax": doubleAssertionRule } });
  }
  if (application) {
    configs.push({ files: patterns,
      plugins: { local: localArchitectureRules,
        "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } } },
      rules: { [extensionExecutor]: ["error", explicitExtensionOptions(ruleControls)] } });
    if (sourceRoot && importSourceFiles) configs.push({
      files: [importSourceFiles],
      ignores: ["**/{__tests__,__mocks__,fixtures,mocks,test,tests,testing}/**"],
      rules: { ...moduleEntryRules, ...moduleSourceRules, ...productionTypeRules },
    });
    configs.push(...createPortableEslintConfigs({ root, application, ruleControls, manifest: typedPatterns, ignores: ignored, respectGitignore }));
  }
  return configs;
}
