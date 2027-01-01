import path from "node:path";

import tseslint from "typescript-eslint";

import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import { builtinEslintPlugins } from "#src/features/analysis/infrastructure/eslint/builtin-eslint-plugins.js";
import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { createEntrypointEslintConfigs } from "#src/features/analysis/infrastructure/eslint/entrypoint-eslint-config.js";
import {
  noRelativeInternalImportsConfig,
  publicEntrypointOptions,
} from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { createFeatureBoundaryConfig } from "#src/features/analysis/infrastructure/eslint/feature-boundary-config.js";
import { createImportBoundaryPolicies } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import { createRuntimeEslintConfigs } from "#src/features/analysis/infrastructure/eslint/runtime-eslint-config.js";
import { createImportResolvers, createSourcePolicyConfig, packageImportPathGroups } from "#src/features/analysis/infrastructure/eslint/source-policy-config.js";
import { productionTypeConfig, supportingEslintConfigs } from "#src/features/analysis/infrastructure/eslint/supporting-eslint-config.js";
import { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/eslint/typescript-rule-adapter.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS, createReferenceArchitecture, normalizeArchitecture,
  packageFeatureEntries, resolveClientTesting,
} from "#src/features/architecture/index.js";
import { repositoryLibraryIntegrations, testFilePatterns } from "#src/features/repository/observations.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";


import type { Linter } from "eslint";

type EffectiveConfig = ReturnType<typeof ownerContext>;

const { architecture: architectureMessages } = lintMessageRegistry;

function normalizePath(value: string): string;
function normalizePath(value: string | null | undefined): string | null;
function normalizePath(value: string | null | undefined) {
  if (value === null || value === undefined) return null;
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  return normalized.replace(/\/$/, "") || ".";
}

function nestedGlob(root: string, suffix: string): string;
function nestedGlob(root: string | null, suffix: string): string | null;
function nestedGlob(root: string | null, suffix: string) {
  if (!root) return null;
  return root === "." ? suffix : `${root}/${suffix}`;
}

function compact(values: (string | null)[]) {
  return values.filter((value): value is string => Boolean(value));
}

const featureElementTypes = [
  "feature-domain",
  "feature-application",
  "feature-infrastructure",
  "feature-ui",
  "feature-composition",
  "feature-module",
];

/** Inspect shipped implementations without constructing config or scanning a repo. */
export function hasBuiltinEslintExecutor(executor: Executor): boolean {
  if (executor.integration === "core-rule") return executor.provider === "eslint" &&
    ["no-control-regex", "no-restricted-syntax"].includes(executor.rule);
  const plugins = builtinEslintPlugins();
  const separator = executor.rule.lastIndexOf("/");
  const namespace = executor.rule.slice(0, separator);
  const providers: Record<string, string> = {
    local: "monoatlas",
    "monoatlas-xstate": "monoatlas",
    "relative-import-extension": "monoatlas",
    "internal-import-alias": "monoatlas",
    "monoatlas-react-hooks": "eslint-plugin-react-hooks",
    vitest: "@vitest/eslint-plugin",
    boundaries: "eslint-plugin-boundaries",
    "@typescript-eslint": "typescript-eslint",
    "@tanstack/query": "@tanstack/eslint-plugin-query",
    "granular-selectors": "eslint-plugin-granular-selectors",
  };
  const rule = (plugins[namespace] as { rules?: Record<string, unknown> } | undefined)?.rules?.[executor.rule.slice(separator + 1)];
  return executor.provider === providers[namespace] &&
    ["eslint-plugin", "custom-eslint-rule"].includes(executor.integration) &&
    !!rule && typeof rule === "object" && "create" in rule && typeof rule.create === "function";
}

/** Shared TypeScript setup for repository owners. Type-aware checks use only the
 * explicitly selected project; without one, syntax rules remain available. */
export function createCommonTypeScriptConfig({ files, root, project, ruleControls = {}, sourceLint = true }: {
  files: string[];
  root: string;
  project: string | null;
  ruleControls?: Record<string, unknown>;
  sourceLint?: boolean;
}): ReturnType<typeof adaptTypeScriptRuleConfig> {
  if (files.length === 0) return adaptTypeScriptRuleConfig([], { ruleControls, root });
  const config = !sourceLint
    ? tseslint.config({ files, languageOptions: {
        parser: tseslint.parser,
        parserOptions: project ? { project, tsconfigRootDir: root } : {},
      } })
    : project
    ? tseslint.config({
        files,
        extends: [...tseslint.configs.recommendedTypeChecked],
        languageOptions: { parserOptions: { project, tsconfigRootDir: root } },
        rules: {
          "@typescript-eslint/no-explicit-any": "error",
          "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports", fixStyle: "separate-type-imports" }],
          "@typescript-eslint/consistent-type-exports": "error",
          "@typescript-eslint/no-unnecessary-type-assertion": "error",
          "@typescript-eslint/no-floating-promises": "error",
          "@typescript-eslint/no-misused-promises": "error",
        },
      })
    : tseslint.config({ files, extends: [...tseslint.configs.recommended] });
  return adaptTypeScriptRuleConfig(config, { ruleControls, root });
}

export function createBaseEslintConfig({ effectiveConfig, resolverContext, clientRuntime = true, packageRuntime = null }: { effectiveConfig: EffectiveConfig; resolverContext: object; clientRuntime?: boolean; packageRuntime?: { files: string[]; capabilities: readonly string[] }[] | null }): {
  baseConfig: Linter.Config[];
  extensionContext: {
    alias: string; aliasPath: (suffix: string) => string; config: EffectiveConfig;
    featureElementTypes: string[]; featurePath: (suffix: string) => string;
    features: string | null; packageFiles: string | null; packagePolicy: EffectiveConfig["packagePolicy"];
    packages: string | null; repositoryRoot: string; source: string;
    sourceFiles: string; testOnlyFilePatterns: string[]; tests: string | null;
  };
} {
  const architecture = normalizeArchitecture(effectiveConfig.architecture);
  if (architecture) createReferenceArchitecture({ architecture, paths: effectiveConfig.paths });
  const { paths, typescript } = effectiveConfig;
  const source = normalizePath(paths.source);
  const features = normalizePath(paths.features);
  const packages = normalizePath(paths.packages);
  const tests = normalizePath(paths.tests);
  const testing = effectiveConfig.testing;
  const alias = normalizePath(effectiveConfig.alias);
  const repositoryRoot = effectiveConfig.root ?? process.cwd();
  const libraryIntegrations = repositoryLibraryIntegrations({ architecture: architecture ?? undefined, paths, root: repositoryRoot, respectGitignore: effectiveConfig.respectGitignore });
  const configuredPublicEntrypointOptions = publicEntrypointOptions(
    effectiveConfig.rules,
    "BOUNDARY-007",
  );
  const publicEntrypoints =
    configuredPublicEntrypointOptions.entrypoints ?? DEFAULT_PUBLIC_ENTRYPOINTS;
  const importBoundaryPolicies = createImportBoundaryPolicies({
    profile: Boolean(architecture),
    messages: architectureMessages,
    publicEntrypoints,
  });
  const featurePublicEntrypointPatterns = features
    ? publicEntrypoints.map((entrypoint) =>
        nestedGlob(features, `*/${entrypoint}`),
      )
    : [];
  const selectedPackage = effectiveConfig.declaredPackageInventory?.find(({ root }) => root === packages);
  if (selectedPackage?.policy.enabled && selectedPackage.policy.layout === "feature-layered") {
    for (const name of Object.keys(selectedPackage.policy.features ?? {})) {
      for (const entry of packageFeatureEntries(selectedPackage.policy, name)) {
        featurePublicEntrypointPatterns.push(nestedGlob(selectedPackage.root, entry));
      }
    }
  }
  if (selectedPackage?.policy.enabled) {
    // Let the rule classify each file against the selected package policy:
    // layered declared entries and opted-in package facades can vary by layout.
    featurePublicEntrypointPatterns.push(
      nestedGlob(selectedPackage.root, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"),
    );
  }
  const aliasPath = (suffix: string) => `${alias}/${suffix}`;
  const packageImportGroups = packageImportPathGroups({
    repositoryRoot,
    packages,
    packagePolicy: effectiveConfig.packagePolicy,
  });
  const sourceModuleFiles = nestedGlob(
    source,
    "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
  );
  const sourceFiles = sourceModuleFiles;
  const packageFiles = nestedGlob(packages, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
  const sourceTypeScriptFiles = nestedGlob(source, "**/*.{cts,mts,ts,tsx}");
  const packageTypeScriptFiles = nestedGlob(packages, "**/*.{cts,mts,ts,tsx}");
  const testOnlyFilePatterns = testFilePatterns(paths, testing);
  const sourceLint = effectiveConfig.sourceLint !== false;
  const clientTesting = clientRuntime && testing.client
    ? resolveClientTesting(paths, testing.client)
    : null;
  const nodeToolingPatterns = [
    "scripts/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
    ".monoatlas/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
    "*.config.{cjs,cts,js,mjs,mts,ts}",
  ];
  const clientRuntimePatterns = clientRuntime
    ? compact([
        sourceModuleFiles,
        ...(clientTesting ? clientTesting.include : []),
        ...(clientTesting ? [nestedGlob(clientTesting.e2eRoot, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}")] : []),
      ])
    : [];
  const disabledFeaturePath = "__monoatlas_features_disabled__";
  const featurePath = (suffix: string) =>
    features
      ? nestedGlob(features, `*/${architecture?.layers[suffix as keyof typeof architecture.layers] ?? suffix}`)
      : `${disabledFeaturePath}/*/${suffix}`;
  const featureModulePattern = features
    ? nestedGlob(features, "*")
    : disabledFeaturePath;
  const sourceElementPattern = source === "." ? "**/*" : source;
  const tsManifest = typescript.manifest;
  const parserProject = typescript.lintProject
    ? path.resolve(repositoryRoot, typescript.lintProject)
    : null;
  const { featurePublicApiConfig, dedicatedTestBoundaryConfig, testSupportConfig } = createEntrypointEslintConfigs({
    featurePublicEntrypointPatterns, testOnlyFilePatterns, testing, resolverContext, repositoryRoot, alias, parserProject,
    source, features, packages, tests, effectiveConfig, libraryIntegrations, publicEntrypoints, configuredPublicEntrypointOptions,
  });
  const { config: adaptedTypeScriptConfig, plugin: adaptedTypeScriptPlugin } = createCommonTypeScriptConfig({
    files: tsManifest,
    root: repositoryRoot,
    project: parserProject,
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    sourceLint,
  });

  const { oxlintImportResolver, typeScriptResolver } = createImportResolvers({
    effectiveConfig, alias, repositoryRoot, source, parserProject,
  });

  const baseConfig = [
  {
    ignores: effectiveConfig.ignores,
  },
  ...(sourceLint ? [noRelativeInternalImportsConfig({
    alias,
    sourceFiles: sourceModuleFiles,
    ruleControls: effectiveConfig.rules,
  })] : []),
  createSourcePolicyConfig({ sourceModuleFiles, packageFiles, resolverContext, repositoryRoot, effectiveConfig,
    alias, parserProject, source, features, packages, tests, libraryIntegrations, publicEntrypoints, testing,
    oxlintImportResolver, typeScriptResolver, sourceLint, clientRuntime, configuredPublicEntrypointOptions, packageImportGroups, aliasPath }),
  ...(featurePublicApiConfig ? [featurePublicApiConfig] : []),
  ...(dedicatedTestBoundaryConfig ? [dedicatedTestBoundaryConfig] : []),
  createFeatureBoundaryConfig({ sourceModuleFiles, packageFiles, testOnlyFilePatterns, repositoryRoot,
    featurePath, architecture, featureModulePattern, source, sourceElementPattern, parserProject, importBoundaryPolicies, aliasPath }),
  productionTypeConfig({ sourceTypeScriptFiles, packageTypeScriptFiles, adaptedTypeScriptPlugin, sourceLint }),
  ...(testSupportConfig ? [testSupportConfig] : []),
  ...createRuntimeEslintConfigs({ sourceLint, clientRuntimePatterns, packageFiles, nodeToolingPatterns,
    effectiveConfig, repositoryRoot, packageRuntime, source, features }),
  ...adaptedTypeScriptConfig,
  ...supportingEslintConfigs({ paths, testing, effectiveConfig, repositoryRoot, libraryIntegrations, parserProject,
    tsManifest, testOnlyFilePatterns }),
  ];
  const extensionContext = {
    alias,
    aliasPath,
    config: effectiveConfig,
    featureElementTypes,
    featurePath,
    features,
    packageFiles,
    packagePolicy: effectiveConfig.packagePolicy,
    packages,
    repositoryRoot,
    source,
    sourceFiles,
    testOnlyFilePatterns,
    tests,
  };
  return { baseConfig: baseConfig as Linter.Config[], extensionContext };
}
