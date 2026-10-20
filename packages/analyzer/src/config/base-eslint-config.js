import stateEngine from "#src/eslint-rules/architecture/state-engine.js";
import stateSelectors from "#src/eslint-rules/architecture/state-selectors.js";
import stateAccess from "#src/eslint-rules/architecture/state-access.js";
import zustandSelected from "#src/eslint-rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/eslint-rules/architecture/zustand-stable-selector.js";
import zustandAtomicSelector from "#src/eslint-rules/architecture/zustand-atomic-selector.js";
import uiHookPlacement from "#src/eslint-rules/architecture/ui-hook-placement.js";
import path from "node:path";

import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { importX } from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";

import noPassThroughPublicApi from "#src/eslint-rules/architecture/no-pass-through-public-api.js";
import noInternalReExports from "#src/eslint-rules/architecture/no-internal-reexports.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaries,
} from "#src/eslint-rules/architecture/package-boundaries.js";
import noSelfPublicEntrypointImport from "#src/eslint-rules/architecture/no-self-public-entrypoint-import.js";
import noPublicApiExportAlias from "#src/eslint-rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/eslint-rules/architecture/no-public-api-wildcard-export.js";
import libraryBoundaries from "#src/eslint-rules/architecture/library-boundaries.js";
import noTypesTypesFile from "#src/eslint-rules/types/no-types-types-file.js";
import relativeImportExtensionRule from "#src/eslint-rules/relative-imports/relative-import-extension.js";
import noRelativeInternalImportsRule from "#src/eslint-rules/relative-imports/no-relative-internal-imports.js";
import publicEntrypointOnly from "#src/eslint-rules/architecture/public-entrypoint-only.js";
import typeFileRequiresExport from "#src/eslint-rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/eslint-rules/types/type-files-only.js";
import testModuleBoundary from "#src/eslint-rules/tests/test-module-boundary.js";
import { lintMessageRegistry } from "#src/registry/index.js";
import { profileBoundaryElements, profileBoundaryPolicies } from "#src/architecture/boundaries.js";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/architecture/reference.js";
import { repositoryLibraryIntegrations } from "#src/config/library-integration-settings.js";
import { createLibraryEslintConfigs, libraryEslintPlugins } from "#src/config/library-eslint-config.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/repository/module-specifier-resolver.js";
import {
  explicitExtensionOptions,
  noRelativeInternalImportsConfig,
  publicEntrypointOptions,
} from "#src/config/eslint-rule-options.js";
import { testFilePatterns } from "#src/testing/test-policy.js";

const { architecture: architectureMessages, typescript: typescriptMessages } = lintMessageRegistry;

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

const featureElementTypes = [
  "feature-domain",
  "feature-application",
  "feature-infrastructure",
  "feature-ui",
  "feature-composition",
  "feature-module",
];

const localArchitectureRules = {
  rules: {
    "no-internal-reexports": noInternalReExports,
    "no-private-package-imports": noPrivatePackageImports,
    "allowed-package-dependencies": allowedPackageDependencies,
    "package-layer-boundaries": packageLayerBoundaries,
    "no-self-public-entrypoint-import": noSelfPublicEntrypointImport,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    "library-boundaries": libraryBoundaries,
    "state-engine": stateEngine,
    "state-selectors": stateSelectors,
    "state-access": stateAccess,
    "zustand-selected": zustandSelected,
    "zustand-stable-selector": zustandStableSelector,
    "zustand-atomic-selector": zustandAtomicSelector,
    "ui-hook-placement": uiHookPlacement,

    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};

/** Inspect shipped implementations without constructing config or scanning a repo. */
export function hasBuiltinEslintExecutor(executor) {
  if (executor.integration === "core-rule") return executor.provider === "eslint" && executor.rule === "no-restricted-syntax";
  const plugins = {
    ...libraryEslintPlugins,
    local: localArchitectureRules,
    "react-hooks": reactHooks,
    boundaries,
    "@typescript-eslint": tseslint.plugin,
    "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } },
    "internal-import-alias": { rules: { "no-relative-imports": noRelativeInternalImportsRule } },
  };
  const separator = executor.rule.lastIndexOf("/");
  return typeof plugins[executor.rule.slice(0, separator)]?.rules?.[executor.rule.slice(separator + 1)]?.create === "function";
}

export function createBaseEslintConfig({ effectiveConfig, resolverCacheKey }) {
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
  const libraryIntegrations = repositoryLibraryIntegrations({ architecture, paths, root: repositoryRoot });
  const configuredPublicEntrypointOptions = publicEntrypointOptions(
    effectiveConfig.rules,
    "ARCH-007",
  );
  const publicEntrypoints =
    configuredPublicEntrypointOptions.entrypoints ?? DEFAULT_PUBLIC_ENTRYPOINTS;
  const featurePublicEntrypointPatterns = features
    ? publicEntrypoints.map((entrypoint) =>
        nestedGlob(features, `*/${entrypoint}`),
      )
    : [];
  const aliasPath = (suffix) => `${alias}/${suffix}`;
  const sourceModuleFiles = nestedGlob(
    source,
    "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
  );
  const sourceFiles = sourceModuleFiles;
  const packageFiles = nestedGlob(packages, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
  const sourceTypeScriptFiles = nestedGlob(source, "**/*.{cts,mts,ts,tsx}");
  const packageTypeScriptFiles = nestedGlob(packages, "**/*.{cts,mts,ts,tsx}");
  const testOnlyFilePatterns = testFilePatterns(paths, testing);
  const disabledFeaturePath = "__repoatlas_features_disabled__";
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
          repoatlas: {
            resolverCacheKey,
            root: repositoryRoot,
            alias,
            paths: { source, features, packages, tests },
            architecture: effectiveConfig.architecture,
            libraryIntegrations,
            scaffolding: effectiveConfig.scaffolding,
            publicEntrypoints,
            packagePolicy: effectiveConfig.packagePolicy,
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
          repoatlas: {
            resolverCacheKey,
            root: repositoryRoot,
            alias,
            paths: { source, features, packages, tests },
            architecture: effectiveConfig.architecture,
            scaffolding: effectiveConfig.scaffolding,
            publicEntrypoints,
            packagePolicy: effectiveConfig.packagePolicy,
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

  const typeScriptResolver = parserProject
    ? {
        "import-x/resolver-next": [
          createTypeScriptImportResolver({
            extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
            project: parserProject,
          }),
        ],
      }
    : {};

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
      repoatlas: {
        resolverCacheKey,
        root: repositoryRoot,
        alias,
        paths: { source, features, packages, tests },
        architecture: effectiveConfig.architecture,
        libraryIntegrations,
        scaffolding: effectiveConfig.scaffolding,
        publicEntrypoints,
        packagePolicy: effectiveConfig.packagePolicy,
        testing,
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
      "local/package-layer-boundaries": "error",
      "local/library-boundaries": "error",
      "local/state-engine": "error",
      "local/state-selectors": "error",
      "local/state-access": "error",
      "local/zustand-selected": "error",
      "local/zustand-stable-selector": "error",
      "local/zustand-atomic-selector": "error",
      "local/ui-hook-placement": "error",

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
          pattern: architecture ? "__repoatlas_legacy_overlays_disabled__" : featurePath("overlays"),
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
            ...(architecture ? profileBoundaryPolicies(architectureMessages.profileDependency.message) : []),
            ...(architecture ? [{
              from: { element: { type: ["feature-domain", "shared-domain", "shared-pure"] } },
              disallow: { dependency: { source: ["axios", "axios/**", "ky", "ky/**", "@tanstack/*query*", "@tanstack/*query*/**", "firebase", "firebase/**", "@supabase/**", "localforage", "idb", "idb/**"] } },
              message: architectureMessages.domainToInfrastructureFramework.message,
            }] : []),
            {
              from: { element: { type: "feature-domain" } },
              disallow: { to: { element: { type: "feature-application" } } },
              message: architectureMessages.domainToApplication.message,
            },
            {
              from: { element: { type: "feature-domain" } },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.domainToInfrastructure.message,
            },
            {
              from: { element: { type: "feature-domain" } },
              disallow: { to: { element: { type: "feature-ui" } } },
              message: architectureMessages.domainToUi.message,
            },
            {
              from: { element: { type: "feature-application" } },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.applicationToInfrastructure.message,
            },
            {
              from: { element: { type: "feature-application" } },
              disallow: { to: { element: { type: "feature-ui" } } },
              message: architectureMessages.applicationToUi.message,
            },
            {
              from: { element: { type: "feature-ui" } },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.uiToInfrastructure.message,
            },
            {
              from: { element: { type: "feature-infrastructure" } },
              disallow: { to: { element: { type: "feature-ui" } } },
              message: architectureMessages.infrastructureToUi.message,
            },
            ...publicEntrypoints.map((entrypoint) => ({
              from: {
                element: {
                  type: "feature-module",
                  fileInternalPath: entrypoint,
                },
              },
              dependency: { nodeKind: "export" },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.publicInfrastructureExport.message,
            })),
            {
              from: { element: { type: featureElementTypes } },
              disallow: {
                to: {
                  element: {
                    type: "feature-infrastructure",
                    captured: { feature: "!{{from.element.captured.feature}}" },
                  },
                },
              },
              message: architectureMessages.privateInfrastructure.message,
            },
            {
              from: {
                element: {
                  type: ["src-support", "shared", "shared-domain", "shared-ui"],
                },
              },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.privateInfrastructure.message,
            },
            {
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                to: {
                  module: {
                    origin: "external",
                    source: [
                      "react",
                      "react/**",
                      "react-dom",
                      "react-dom/**",
                      "@radix-ui/**",
                      "@xstate/react",
                      "lucide-react",
                      "react-resizable-panels",
                    ],
                  },
                },
              },
              message: architectureMessages.domainToUiFramework.message,
            },
            {
              from: { element: { type: ["feature-domain", "shared-domain", ...(architecture ? ["shared-pure"] : [])] } },
              disallow: {
                dependency: {
                    source: [
                      "zustand",
                      "zustand/**",
                      "xstate",
                      "xstate/**",
                      "@xstate/**",
                      aliasPath("store/**"),
                    ],
                },
              },
              message: architectureMessages.domainToStateFramework.message,
            },
            {
              from: { element: { type: ["feature-domain", "shared-domain"] } },
              disallow: {
                dependency: {
                  source: [aliasPath("components/**"), aliasPath("hooks/**")],
                },
              },
              message: architectureMessages.domainToUi.message,
            },
            {
              from: {
                element: {
                  type: [
                    "feature-domain",
                    "feature-application",
                    "feature-infrastructure",
                    "feature-ui",
                  ],
                },
              },
              disallow: {
                to: {
                  element: {
                    type: "feature-composition",
                    captured: { feature: "{{from.element.captured.feature}}" },
                  },
                },
              },
              message: architectureMessages.innerLayerToComposition.message,
            },
            {
              disallow: { to: { file: { categories: "test-only" } } },
              message: architectureMessages.productionToTests.message,
            },
            {
              from: { element: { type: ["shared", "shared-domain", "shared-pure", "shared-ui", "shared-transport"] } },
              disallow: { to: { element: { type: featureElementTypes } } },
              message: architectureMessages.sharedToFeature.message,
            },
            {
              from: { element: { type: ["shared", "shared-domain", "shared-pure", "shared-ui", "shared-transport"] } },
              disallow: { to: { element: { type: "app-composition" } } },
              message: architectureMessages.sharedToApp.message,
            },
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
      "@typescript-eslint": tseslint.plugin,
      local: localArchitectureRules,
    },
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSAsExpression > TSAsExpression",
          message: typescriptMessages.doubleAssertion.message,
        },
      ],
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
      globals: { ...globals.browser },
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
  {
    files: ["**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}"],
    settings: { react: { version: "detect" } },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...reactHooks.configs.flat.recommended.rules,
      // RepoAtlas treats stale reactive dependencies as correctness errors.
      "react-hooks/exhaustive-deps": "error",
      "react/jsx-no-target-blank": "off",
      "react-refresh/only-export-components": [
        "error",
        { allowConstantExport: true },
      ],
    },
  },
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
    files: [
      "scripts/**/*.{js,mjs,mts}",
      ".repoatlas/**/*.{js,mjs}",
      "*.config.js",
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  ...typeScriptConfig,
  ...createLibraryEslintConfigs(libraryIntegrations, { manifest: tsManifest, ignores: testOnlyFilePatterns }),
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
