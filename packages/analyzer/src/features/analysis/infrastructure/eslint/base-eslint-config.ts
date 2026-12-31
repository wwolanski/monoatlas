import fs from "node:fs";
import path from "node:path";

import js from "@eslint/js";
import vitestEslintPlugin from "@vitest/eslint-plugin";
import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import globals from "globals";
import tseslint from "typescript-eslint";

import type { Executor } from "#src/features/analysis/domain/evidence-plan.types.js";
import type { ownerContext } from "#src/features/analysis/infrastructure/eslint/create-config.js";
import { doubleAssertionRule } from "#src/features/analysis/infrastructure/eslint/double-assertion-config.js";
import {
  explicitExtensionOptions,
  noRelativeInternalImportsConfig,
  publicEntrypointOptions,
} from "#src/features/analysis/infrastructure/eslint/eslint-rule-options.js";
import { createImportBoundaryPolicies } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import { identifyImportBoundaryPolicy } from "#src/features/analysis/infrastructure/eslint/import-boundary-policies.js";
import { createLibraryEslintConfigs, libraryEslintPlugins } from "#src/features/analysis/infrastructure/eslint/library-eslint-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createMonoAtlasImportResolver } from "#src/features/analysis/infrastructure/eslint/oxlint-import-resolver.js";
import { createReactEslintConfig } from "#src/features/analysis/infrastructure/eslint/react-eslint-config.js";
import { createReactProviderAdapter } from "#src/features/analysis/infrastructure/eslint/react-provider-adapter.js";
import { coreBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/library-boundaries.js";
import { packageLayerBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import { accessRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { uiTransformPlacementRules } from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-transform-placement.js";
import noRelativeInternalImportsRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/eslint/typescript-rule-adapter.js";
import { createVitestEslintConfigs } from "#src/features/analysis/infrastructure/eslint/vitest-eslint-config.js";
import { extensionExecutor, moduleEntryRules, moduleRules, moduleSourceRules, productionTypeRules } from "#src/features/architecture/contracts.js";
import {
  DEFAULT_PUBLIC_ENTRYPOINTS, corePresentationDependencyPatterns, createReferenceArchitecture,
  domainInfrastructureDependencyPatterns, legacyPresentationDependencyPatterns, normalizeArchitecture,
  packageFeatureEntries, profileBoundaryElements, resolveClientTesting,
} from "#src/features/architecture/index.js";
import { repositoryLibraryIntegrations, testFilePatterns } from "#src/features/repository/observations.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";

import type { Linter } from "eslint";

type EffectiveConfig = ReturnType<typeof ownerContext>;

const { architecture: architectureMessages } = lintMessageRegistry;

const coreJavaScriptRules = {
  ...js.configs.recommended.rules,
  "no-unused-vars": [
    "error",
    {
      argsIgnorePattern: "^_",
      varsIgnorePattern: "^_",
      caughtErrorsIgnorePattern: "^_",
    },
  ],
};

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

function packageImportPathGroups({ repositoryRoot, packages, packagePolicy }: { repositoryRoot: string; packages: string | null; packagePolicy: EffectiveConfig["packagePolicy"] }) {
  if (!packagePolicy?.enabled || !packages) return [];
  let manifest: unknown;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, packages, "package.json"), "utf8"));
  } catch {
    return [];
  }
  const imports = manifest && typeof manifest === "object" && "imports" in manifest ? manifest.imports : null;
  if (!imports || typeof imports !== "object" || Array.isArray(imports)) return [];
  return Object.keys(imports).filter((specifier) => specifier.startsWith("#")).map((specifier) => ({
    pattern: specifier.replaceAll("*", "**"),
    group: "internal",
  }));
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
  const plugins: Record<string, object> = {
    ...libraryEslintPlugins,
    local: localArchitectureRules,
    "monoatlas-react-hooks": createReactProviderAdapter({ ruleControls: {}, root: process.cwd() }),
    vitest: vitestEslintPlugin,
    boundaries,
    "@typescript-eslint": tseslint.plugin,
    "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } },
    "internal-import-alias": { rules: { "no-relative-imports": noRelativeInternalImportsRule } },
  };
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
  const { config: adaptedTypeScriptConfig, plugin: adaptedTypeScriptPlugin } = createCommonTypeScriptConfig({
    files: tsManifest,
    root: repositoryRoot,
    project: parserProject,
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    sourceLint,
  });

  const applicationAlias = effectiveConfig.owner?.kind === "application"
    ? { [alias]: [path.resolve(repositoryRoot, source)] } : null;
  // Keep the resolver's serializable inputs beside the MonoAtlas settings so
  // the Oxlint bridge can reconstruct the resolver instance in its JS runtime.
  const oxlintImportResolver = parserProject || applicationAlias ? {
    ...(parserProject ? { project: parserProject } : {}),
    ...(applicationAlias ? { alias: applicationAlias } : {}),
  } : null;
  const typeScriptResolver = parserProject || applicationAlias ? {
    "import-x/resolver-next": [
      createMonoAtlasImportResolver({
        extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
        ...(parserProject ? { project: parserProject } : {}),
        // JavaScript uses the explicit application alias without needing
        // membership in a TypeScript parser program.
        ...(applicationAlias ? { alias: applicationAlias } : {}),
      }),
    ],
  } : {};

  const baseConfig = [
  {
    ignores: effectiveConfig.ignores,
  },
  ...(sourceLint ? [noRelativeInternalImportsConfig({
    alias,
    sourceFiles: sourceModuleFiles,
    ruleControls: effectiveConfig.rules,
  })] : []),
  {
    files: compact([sourceModuleFiles, packageFiles]),
    settings: {
      monoatlas: {
        resolverContext,
        root: repositoryRoot,
        respectGitignore: effectiveConfig.respectGitignore,
        alias,
        moduleResolutionProjects: parserProject ? [parserProject] : [],
        paths: { source, features, packages, tests },
        architecture: effectiveConfig.architecture,
        libraryIntegrations,
        scaffolding: effectiveConfig.scaffolding,
        publicEntrypoints,
        packagePolicy: effectiveConfig.packagePolicy,
        packageRoot: effectiveConfig.pkg?.root ?? null,
        workspacePackages: effectiveConfig.workspacePackages,
        packageContract: effectiveConfig.pkg?.contract ?? null,
        declaredPackageInventory: effectiveConfig.declaredPackageInventory,
        testing,
        ...(oxlintImportResolver ? { oxlintImportResolver } : {}),
      },
      ...typeScriptResolver,
      "boundaries/additional-dependency-nodes": [
        { selector: "TSImportType > Literal", name: "typescript-import-type", kind: "type" },
        { selector: "TSExternalModuleReference > Literal", name: "typescript-import-equals", kind: "value" },
      ],
    },
    plugins: {
      "import-x": importX,
      local: localArchitectureRules,
      "relative-import-extension": {
        rules: { "require-extension": relativeImportExtensionRule },
      },
    },
    rules: {
      "import-x/no-unresolved": sourceLint ? "error" : "off",
      ...moduleRules,
      ...moduleSourceRules,
      ...Object.fromEntries(Object.keys(packageLayerBoundaryRules).map((name) => [`local/${name}`, "error"])),
      // Core package roles are policy checks for portable packages too.
      ...Object.fromEntries(Object.keys(coreBoundaryRules).map((name) => [`local/${name}`, "error"])),
      ...(clientRuntime ? {
        ...Object.fromEntries(Object.keys(libraryBoundaryRules).map((name) => [`local/${name}`, "error"])),
        ...Object.fromEntries(Object.keys(engineRules).map((name) => [`local/${name}`, "error"])),
        "local/selector-runtime-dependencies": "error",
        "local/selector-external-effects": "error",
        "local/selector-input-mutation": "error",
        ...Object.fromEntries(Object.keys(accessRules).map((name) => [`local/${name}`, "error"])),
        "local/zustand-selected": "error",
        "local/zustand-stable-selector": "error",
        "local/zustand-atomic-selector": "error",
        "local/ui-hook-placement": "error",
        ...Object.fromEntries(Object.keys(localStateRules).map((name) => [`local/${name}`, "error"])),
        ...Object.fromEntries(Object.keys(uiModelPurityRules).map((name) => [`local/${name}`, "error"])),
        "local/explicit-port-dependencies": "error",
        ...Object.fromEntries(Object.keys(portAdapterBoundaryRules).map((name) => [`local/${name}`, "error"])),
        "local/ui-model-placement": "error",
        "local/state-023": "warn",
        "local/state-024": "warn",
        ...Object.fromEntries(Object.keys(uiTransformPlacementRules).map((name) => [`local/${name}`, "warn"])),
      } : {}),

      "local/no-self-public-entrypoint-import": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      "local/public-entrypoint-only": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      "local/test-module-boundary": [
        "error",
        configuredPublicEntrypointOptions,
      ],
      ...(sourceLint ? { "import-x/order": [
        "error",
        {
          groups: [
            "builtin",
            "external",
            "internal",
            ["parent", "sibling", "index"],
            "type",
          ],
          pathGroups: [
            ...packageImportGroups,
            {
              pattern: aliasPath("platform/**"),
              group: "internal",
              position: "before",
            },
            {
              pattern: aliasPath("store/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: `${alias}/{domain,runtime}/**`,
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("features/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("lib/**"),
              group: "internal",
              position: "after",
            },
            {
              pattern: aliasPath("components/ui/**"),
              group: "internal",
              position: "after",
            },
          ],
          pathGroupsExcludedImportTypes: ["builtin"],
          alphabetize: { order: "asc", caseInsensitive: true },
          "newlines-between": "always",
        },
      ] } : {}),
      ...(sourceLint ? { [extensionExecutor]: ["error", explicitExtensionOptions(effectiveConfig.rules)] } : {}),
    },
  },
  ...(featurePublicApiConfig ? [featurePublicApiConfig] : []),
  ...(dedicatedTestBoundaryConfig ? [dedicatedTestBoundaryConfig] : []),
  {
    files: compact([sourceModuleFiles, packageFiles]),
    ignores: testOnlyFilePatterns,
    plugins: { boundaries },
    settings: {
      "boundaries/root-path": repositoryRoot,
      "boundaries/elements": [
        {
          type: "feature-domain",
          pattern: featurePath("domain"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-application",
          pattern: featurePath("application"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-infrastructure",
          pattern: featurePath("infrastructure"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-ui",
          pattern: featurePath(architecture ? "ui" : "components"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-ui",
          pattern: architecture ? "__monoatlas_legacy_overlays_disabled__" : featurePath("overlays"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          // This is the feature-local composition root, not an Application/UI layer.
          type: "feature-composition",
          pattern: featurePath("composition"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-module",
          pattern: featureModulePattern,
          capture: ["feature"],
          partialMatch: false,
        },
        ...(architecture ? profileBoundaryElements(source) : []),
        {
          type: "shared",
          pattern: nestedGlob(source, "shared"),
          partialMatch: false,
        },
        {
          type: "shared-domain",
          pattern: nestedGlob(source, "domain"),
          partialMatch: false,
        },
        {
          type: "app-composition",
          pattern: nestedGlob(source, "app"),
          partialMatch: false,
        },
        {
          type: "shared-ui",
          pattern: nestedGlob(source, "components/ui"),
          partialMatch: false,
        },
        {
          type: "src-support",
          pattern: sourceElementPattern,
          partialMatch: false,
        },
      ],
      "boundaries/files": testOnlyFilePatterns.map((pattern: string) => ({
        category: "test-only",
        pattern,
      })),
      ...(parserProject
        ? {
            "import/resolver": {
              typescript: {
                extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
                project: parserProject,
              },
            },
          }
        : {}),
    },
    rules: {
      "boundaries/dependencies": [
        "error",
        {
          default: "allow",
          checkAllOrigins: true,
          checkInternals: true,
          checkUnknownLocals: true,
          policies: [
            ...importBoundaryPolicies,
            ...(architecture ? [identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", "shared-pure"] } },
              disallow: { dependency: { source: domainInfrastructureDependencyPatterns } },
              message: architectureMessages.domainToInfrastructureFramework.message,
            }, "BOUNDARY-012")] : []),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                to: {
                  module: {
                    origin: "external",
                    source: architecture ? corePresentationDependencyPatterns : legacyPresentationDependencyPatterns,
                  },
                },
              },
              message: architectureMessages.domainToUiFramework.message,
            }, "BOUNDARY-011"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                dependency: {
                    source: [
                      "zustand",
                      "zustand/**",
                      "xstate",
                      "xstate/**",
                      "@xstate/**",
                    ],
                },
              },
              message: architectureMessages.domainStateFramework.message,
            }, "BOUNDARY-014"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: { dependency: { source: [aliasPath("store/**")] } },
              message: architectureMessages.domainApplicationStore.message,
            }, "BOUNDARY-015"),
            identifyImportBoundaryPolicy({
              from: { element: { type: ["feature-domain", "shared-domain"] } },
              disallow: {
                dependency: {
                  source: [aliasPath("components/**"), aliasPath("hooks/**")],
                },
              },
              message: architectureMessages.domainToUi.message,
            }, "BOUNDARY-003"),
          ],
        },
      ],
    },
  },
  {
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
  },
  ...(testSupportConfig ? [testSupportConfig] : []),
  {
    files: ["**/*.{js,jsx,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      parserOptions: {
        ecmaVersion: "latest",
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
    },
    rules: {
      ...(sourceLint ? coreJavaScriptRules : {}),
    },
  },
  ...(clientRuntimePatterns.length ? [{
    files: clientRuntimePatterns,
    ignores: compact([packageFiles, "**/*.{cjs,cts}", ...nodeToolingPatterns]),
    languageOptions: { globals: { ...globals.browser } },
  }] : []),
  {
    files: ["**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: { ...globals.node },
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "commonjs",
      },
    },
    rules: {
      ...(sourceLint ? coreJavaScriptRules : {}),
    },
  },
  ...(clientRuntimePatterns.length ? [{
    ...createReactEslintConfig({
      files: clientRuntimePatterns,
      ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
      root: repositoryRoot,
      jsx: false,
    }),
    ignores: compact([packageFiles, ...nodeToolingPatterns]),
  }, {
    files: clientRuntimePatterns,
    ignores: compact([packageFiles, ...nodeToolingPatterns, "**/*.{cjs,cts}"]),
    languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  }] : []),
  ...(packageRuntime ?? (packageFiles ? [{ files: [packageFiles], capabilities: ["node"] }] : [])).map(({ files, capabilities }) => ({
    files,
    languageOptions: { globals: {
      ...(capabilities.includes("browser") ? globals.browser : {}),
      ...(capabilities.some((capability) => capability === "node" || capability === "tooling") ? globals.node : {}),
    } },
  })),
  {
    files: ["**/*.{cts,mts,ts,tsx}"],
    rules: {
      // TypeScript declares component props in the type system, so the React
      // runtime prop-types rule must not require a duplicate declaration.
      "react/prop-types": "off",
    },
  },
  {
    files: compact([
      nestedGlob(source, "components/**/*.{js,jsx}"),
      nestedGlob(source, "app/providers/**/*.{js,jsx}"),
      nestedGlob(features, "*/components/**/*.{js,jsx}"),
    ]),
    rules: {
      "react/prop-types": "off",
    },
  },
  {
    files: nodeToolingPatterns,
    languageOptions: {
      globals: globals.node,
    },
  },
  ...adaptedTypeScriptConfig,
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
