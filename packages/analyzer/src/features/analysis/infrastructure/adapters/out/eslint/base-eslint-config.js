import fs from "node:fs";
import path from "node:path";

import js from "@eslint/js";
import vitestEslintPlugin from "@vitest/eslint-plugin";
import boundaries from "eslint-plugin-boundaries";
import { importX } from "eslint-plugin-import-x";
import react from "eslint-plugin-react";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";


import { doubleAssertionRule } from "#src/features/analysis/infrastructure/adapters/out/eslint/double-assertion-config.js";
import {
  explicitExtensionOptions,
  noRelativeInternalImportsConfig,
  publicEntrypointOptions,
} from "#src/features/analysis/infrastructure/adapters/out/eslint/eslint-rule-options.js";
import { createImportBoundaryPolicies } from "#src/features/analysis/infrastructure/adapters/out/eslint/import-boundary-policies.js";
import { identifyImportBoundaryPolicy } from "#src/features/analysis/infrastructure/adapters/out/eslint/import-boundary-policies.js";
import { createLibraryEslintConfigs, libraryEslintPlugins } from "#src/features/analysis/infrastructure/adapters/out/eslint/library-eslint-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/local-architecture-plugin.js";
import { createMonoAtlasImportResolver } from "#src/features/analysis/infrastructure/adapters/out/eslint/oxlint-import-resolver.js";
import { createReactProviderAdapter, reactProviderRecommendedRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/react-provider-adapter.js";
import { coreBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/core-boundaries.js";
import { libraryBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/library-boundaries.js";
import { packageLayerBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/package-boundaries.js";
import { portAdapterBoundaryRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/port-adapter-boundaries.js";
import { accessRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-access.js";
import { engineRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/state-engine.js";
import { localStateRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-local-state.js";
import { uiModelPurityRules } from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-model-purity.js";
import noRelativeInternalImportsRule from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/no-relative-internal-imports.js";
import relativeImportExtensionRule from "#src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/relative-import-extension.js";
import { adaptTypeScriptRuleConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/typescript-rule-adapter.js";
import { createVitestEslintConfigs } from "#src/features/analysis/infrastructure/adapters/out/eslint/vitest-eslint-config.js";
import { profileBoundaryElements } from "#src/features/architecture/domain/boundaries.js";
import { resolveClientTesting } from "#src/features/architecture/domain/client-testing.js";
import { corePresentationDependencyPatterns, legacyPresentationDependencyPatterns, domainInfrastructureDependencyPatterns } from "#src/features/architecture/domain/core-boundary-contract.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/features/architecture/domain/feature-public-entrypoints.js";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/features/architecture/domain/reference.js";
import { repositoryLibraryIntegrations } from "#src/features/repository/infrastructure/adapters/out/library-integration-observation.js";
import { testFilePatterns } from "#src/features/repository/infrastructure/adapters/out/test-policy.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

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

function normalizePath(value) {
  if (value === null || value === undefined) return null;
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  return normalized.replace(/\/$/, "") || ".";
}

function nestedGlob(root, suffix) {
  if (!root) return null;
  return root === "." ? suffix : `${root}/${suffix}`;
}

function compact(values) {
  return values.filter(Boolean);
}

function packageImportPathGroups({ repositoryRoot, packages, packagePolicy }) {
  if (!packagePolicy?.enabled || !packages) return [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(repositoryRoot, packages, "package.json"), "utf8"));
  } catch {
    return [];
  }
  const imports = manifest?.imports;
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
export function hasBuiltinEslintExecutor(executor) {
  if (executor.integration === "core-rule") return executor.provider === "eslint" &&
    ["no-control-regex", "no-restricted-syntax"].includes(executor.rule);
  const plugins = {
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
  const providers = {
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
  return executor.provider === providers[namespace] &&
    ["eslint-plugin", "custom-eslint-rule"].includes(executor.integration) &&
    typeof plugins[namespace]?.rules?.[executor.rule.slice(separator + 1)]?.create === "function";
}

export function createBaseEslintConfig({ effectiveConfig, resolverContext, clientRuntime = true, packageRuntime = null }) {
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
  const reactHooksAdapter = createReactProviderAdapter({
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    root: repositoryRoot,
  });
  const libraryIntegrations = repositoryLibraryIntegrations({ architecture, paths, root: repositoryRoot });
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
  const aliasPath = (suffix) => `${alias}/${suffix}`;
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
  const featurePath = (suffix) =>
    features
      ? nestedGlob(features, `*/${architecture?.layers[suffix] ?? suffix}`)
      : `${disabledFeaturePath}/*/${suffix}`;
  const featureModulePattern = features
    ? nestedGlob(features, "*")
    : disabledFeaturePath;
  const sourceElementPattern = source === "." ? "**/*" : source;
  const tsManifest = typescript.manifest;
  const parserProject = typescript.lintProject
    ? path.resolve(repositoryRoot, typescript.lintProject)
    : null;
  const featurePublicApiConfig = features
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
            declaredPackageInventory: effectiveConfig.declaredPackageInventory,
            testing,
          },
        },
        plugins: { local: localArchitectureRules },
        rules: {
          "local/no-pass-through-public-api": "error",
          "local/no-public-api-export-alias": "error",
          "local/no-public-api-wildcard-export": "error",
        },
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
  const typeScriptConfig =
    tsManifest.length === 0
      ? []
      : parserProject
        ? tseslint.config({
            files: tsManifest,
            extends: [...tseslint.configs.recommendedTypeChecked],
            languageOptions: {
              parserOptions: {
                // Explicitly use init's detected project set. This preserves
                // app/e2e/scripts boundaries without nearest-config guesses.
                project: parserProject,
                tsconfigRootDir: repositoryRoot,
              },
            },
            rules: {
              "@typescript-eslint/no-explicit-any": "error",
              "@typescript-eslint/consistent-type-imports": [
                "error",
                {
                  prefer: "type-imports",
                  fixStyle: "separate-type-imports",
                },
              ],
              "@typescript-eslint/consistent-type-exports": "error",
              "@typescript-eslint/no-unnecessary-type-assertion": "error",
              "@typescript-eslint/no-floating-promises": "error",
              "@typescript-eslint/no-misused-promises": "error",
            },
          })
        : tseslint.config({
            files: tsManifest,
            extends: [...tseslint.configs.recommended],
          });
  const { config: adaptedTypeScriptConfig, plugin: adaptedTypeScriptPlugin } = adaptTypeScriptRuleConfig(typeScriptConfig, {
    ruleControls: normalizeRuleControls(effectiveConfig.rules ?? {}),
    root: repositoryRoot,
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
  noRelativeInternalImportsConfig({
    alias,
    sourceFiles: sourceModuleFiles,
    ruleControls: effectiveConfig.rules,
  }),
  {
    files: compact([sourceModuleFiles, packageFiles]),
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
      "import-x/no-unresolved": "error",
      "local/no-internal-reexports": "error",
      "local/no-private-package-imports": "error",
      "local/allowed-package-dependencies": "error",
      ...Object.fromEntries(Object.keys(packageLayerBoundaryRules).map((name) => [`local/${name}`, "error"])),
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
      ...Object.fromEntries(Object.keys(coreBoundaryRules).map((name) => [`local/${name}`, "error"])),
      "local/explicit-port-dependencies": "error",
      ...Object.fromEntries(Object.keys(portAdapterBoundaryRules).map((name) => [`local/${name}`, "error"])),
      "local/ui-model-placement": "error",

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
      "import-x/order": [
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
      ],
      "relative-import-extension/require-extension": [
        "error",
        explicitExtensionOptions(effectiveConfig.rules),
      ],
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
      "boundaries/files": testOnlyFilePatterns.map((pattern) => ({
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
      "no-restricted-syntax": doubleAssertionRule,
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "local/no-types-types-file": "error",
      "local/type-file-requires-export": "error",
      "local/type-files-only": "error",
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
      ...coreJavaScriptRules,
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
      ...coreJavaScriptRules,
    },
  },
  ...(clientRuntimePatterns.length ? [{
    files: clientRuntimePatterns,
    ignores: compact([packageFiles, ...nodeToolingPatterns]),
    settings: { react: { version: "detect" } },
    plugins: {
      react,
      "monoatlas-react-hooks": reactHooksAdapter,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...Object.fromEntries(Object.entries(reactProviderRecommendedRules)
        .map(([name, severity]) => [`monoatlas-react-hooks/${name.slice("react-hooks/".length)}`, severity])),
      // MonoAtlas treats stale reactive dependencies as correctness errors.
      "monoatlas-react-hooks/exhaustive-deps": "error",
      "react/jsx-no-target-blank": "off",
      "react-refresh/only-export-components": [
        "error",
        { allowConstantExport: true },
      ],
    },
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
  return { baseConfig, extensionContext };
}
