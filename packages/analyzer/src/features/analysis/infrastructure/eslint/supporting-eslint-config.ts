import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import { createLibraryEslintConfigs } from "#src/features/analysis/infrastructure/eslint/library-eslint-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import type { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/eslint/typescript-rule-adapter.js";
import { createVitestEslintConfigs } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";
import { productionTypeRules } from "#src/features/architecture/contracts.js";
import type { repositoryLibraryIntegrations } from "#src/features/repository/observations.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";

import type { Linter } from "eslint";

type EffectiveConfig = ReturnType<typeof ownerContext>;

export function productionTypeConfig({ sourceTypeScriptFiles, packageTypeScriptFiles, adaptedTypeScriptPlugin, sourceLint }: {
  sourceTypeScriptFiles: string; packageTypeScriptFiles: string | null;
  adaptedTypeScriptPlugin: ReturnType<typeof adaptTypeScriptRuleConfig>["plugin"]; sourceLint: boolean;
}): Pick<Linter.Config, "files"> & { plugins: {
  "@typescript-eslint": ReturnType<typeof adaptTypeScriptRuleConfig>["plugin"]; local: typeof localArchitectureRules;
}; rules: Partial<typeof productionTypeRules> & { "no-restricted-syntax"?: typeof doubleAssertionRule;
  "@typescript-eslint/explicit-module-boundary-types"?: "error" } } {
  const compact = (values: (string | null)[]) => values.filter((value): value is string => Boolean(value));
  return {
    // TYPE-002/006/007 describe local production module boundaries. TYPE-001,
    // TYPE-003 and TYPE-004 require the repository-wide type-locality checker.
    // executable TypeScript contract fixtures under test/types are kept out
    // of this production-only policy block.
    files: compact([sourceTypeScriptFiles, packageTypeScriptFiles]),
    plugins: {
      "@typescript-eslint": adaptedTypeScriptPlugin,
      local: localArchitectureRules,
    },
    rules: {
      ...(sourceLint ? { "no-restricted-syntax": doubleAssertionRule,
        "@typescript-eslint/explicit-module-boundary-types": "error", ...productionTypeRules } : {}),
    },
  };
}

export function supportingEslintConfigs({ paths, testing, effectiveConfig, repositoryRoot, libraryIntegrations, parserProject,
  tsManifest, testOnlyFilePatterns }: {
  paths: EffectiveConfig["paths"]; testing: EffectiveConfig["testing"]; effectiveConfig: EffectiveConfig; repositoryRoot: string;
  libraryIntegrations: ReturnType<typeof repositoryLibraryIntegrations>; parserProject: string | null; tsManifest: string[]; testOnlyFilePatterns: string[];
}): (ReturnType<typeof createVitestEslintConfigs>[number] | ReturnType<typeof createLibraryEslintConfigs>[number])[] {
  return [
  ...createVitestEslintConfigs({
    paths,
    testing,
    packagePlans: effectiveConfig.packageTestPlans,
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    root: repositoryRoot,
  }),
  ...createLibraryEslintConfigs(libraryIntegrations, {
    manifest: parserProject ? tsManifest : [],
    ignores: testOnlyFilePatterns,
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    root: repositoryRoot,
  }),
  ];
}
