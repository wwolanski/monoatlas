import tseslint from "typescript-eslint";

import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import type { publicEntrypointOptions } from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { moduleEntryRules } from "#src/features/architecture/contracts.js";
import type { repositoryLibraryIntegrations } from "#src/features/repository/observations.js";

import type { Linter } from "eslint";

type EffectiveConfig = ReturnType<typeof ownerContext>;

export function createEntrypointEslintConfigs({ featurePublicEntrypointPatterns, testOnlyFilePatterns, testing, resolverContext,
  repositoryRoot, alias, parserProject, source, features, packages, tests, effectiveConfig, libraryIntegrations, publicEntrypoints,
  configuredPublicEntrypointOptions }: {
  featurePublicEntrypointPatterns: string[]; testOnlyFilePatterns: string[]; testing: EffectiveConfig["testing"];
  resolverContext: object; repositoryRoot: string; alias: string; parserProject: string | null;
  source: string; features: string | null; packages: string | null; tests: string | null; effectiveConfig: EffectiveConfig;
  libraryIntegrations: ReturnType<typeof repositoryLibraryIntegrations>; publicEntrypoints: readonly string[];
  configuredPublicEntrypointOptions: ReturnType<typeof publicEntrypointOptions>;
}): { featurePublicApiConfig: Linter.Config | null; dedicatedTestBoundaryConfig: Linter.Config | null; testSupportConfig: Linter.Config | null } {
  const featurePublicApiConfig = featurePublicEntrypointPatterns.length
    ? {
        files: featurePublicEntrypointPatterns,
        settings: {
          monoatlas: {
            resolverContext,
            root: repositoryRoot,
            alias,
            moduleResolutionProjects: parserProject ? [parserProject] : [],
            paths: { source, features, packages, tests },
            architecture: effectiveConfig.architecture,
            libraryIntegrations,
            scaffolding: effectiveConfig.scaffolding,
            publicEntrypoints,
            packagePolicy: effectiveConfig.packagePolicy,
            packageRoot: effectiveConfig.pkg?.root ?? null,
            packageContract: effectiveConfig.pkg?.contract ?? null,
            declaredPackageInventory: effectiveConfig.declaredPackageInventory,
            testing,
          },
        },
        plugins: { local: localArchitectureRules },
        rules: { ...moduleEntryRules },
      }
    : null;
  const dedicatedTestBoundaryConfig = testOnlyFilePatterns.length
    ? {
        files: testOnlyFilePatterns,
        languageOptions: { parser: tseslint.parser },
        settings: {
          monoatlas: {
            resolverContext,
            root: repositoryRoot,
            alias,
            moduleResolutionProjects: parserProject ? [parserProject] : [],
            paths: { source, features, packages, tests },
            architecture: effectiveConfig.architecture,
            scaffolding: effectiveConfig.scaffolding,
            publicEntrypoints,
            packagePolicy: effectiveConfig.packagePolicy,
            declaredPackageInventory: effectiveConfig.declaredPackageInventory,
            testing,
          },
        },
        plugins: { local: localArchitectureRules },
        rules: {
          "local/public-entrypoint-only": [
            "error",
            configuredPublicEntrypointOptions,
          ],
          "local/test-module-boundary": [
            "error",
            configuredPublicEntrypointOptions,
          ],
        },
      }
    : null;
  const testSupportConfig = testing.supportPatterns.length
    ? {
        // Test-support TypeScript is executable fixture/mock code rather than
        // part of the production typed-ESLint project.
        files: testing.supportPatterns,
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
          },
        },
      }
    : null;
  return { featurePublicApiConfig: featurePublicApiConfig as Linter.Config | null,
    dedicatedTestBoundaryConfig: dedicatedTestBoundaryConfig as Linter.Config | null, testSupportConfig: testSupportConfig };
}
