import { engineRules } from "#src/infrastructure/eslint/rules/architecture/state-engine.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/infrastructure/eslint/rules/architecture/state-selectors.js";
import { accessRules } from "#src/infrastructure/eslint/rules/architecture/state-access.js";
import zustandSelected from "#src/infrastructure/eslint/rules/architecture/zustand-selected.js";
import zustandStableSelector from "#src/infrastructure/eslint/rules/architecture/zustand-stable-selector.js";
import zustandAtomicSelector from "#src/infrastructure/eslint/rules/architecture/zustand-atomic-selector.js";
import uiHookPlacement from "#src/infrastructure/eslint/rules/architecture/ui-hook-placement.js";
import { localStateRules } from "#src/infrastructure/eslint/rules/architecture/ui-local-state.js";
import uiModelPlacement from "#src/infrastructure/eslint/rules/architecture/ui-model-placement.js";
import { uiModelPurityRules } from "#src/infrastructure/eslint/rules/architecture/ui-model-purity.js";
import { coreBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/core-boundaries.js";
import { explicitPortDependencyRules } from "#src/infrastructure/eslint/rules/architecture/explicit-port-dependencies.js";
import { portAdapterBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/port-adapter-boundaries.js";
import path from "node:path";

import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import globals from "globals";
import react from "eslint-plugin-react";
import reactRefresh from "eslint-plugin-react-refresh";
import { createReactProviderAdapter, reactProviderRecommendedRules } from "#src/infrastructure/eslint/react-provider-adapter.js";
import { createTypeScriptImportResolver } from "eslint-import-resolver-typescript";
import { importX } from "eslint-plugin-import-x";
import tseslint from "typescript-eslint";
import { createVitestEslintConfigs, vitestEslintPlugin } from "#src/infrastructure/eslint/vitest-eslint-config.js";
import { identifyImportBoundaryPolicy } from "#src/infrastructure/eslint/import-boundary-policies.js";

import noPassThroughPublicApi from "#src/infrastructure/eslint/rules/architecture/no-pass-through-public-api.js";
import noInternalReExports from "#src/infrastructure/eslint/rules/architecture/no-internal-reexports.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaryRules,
} from "#src/infrastructure/eslint/rules/architecture/package-boundaries.js";
import noSelfPublicEntrypointImport from "#src/infrastructure/eslint/rules/architecture/no-self-public-entrypoint-import.js";
import noPublicApiExportAlias from "#src/infrastructure/eslint/rules/architecture/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/infrastructure/eslint/rules/architecture/no-public-api-wildcard-export.js";
import { libraryBoundaryRules } from "#src/infrastructure/eslint/rules/architecture/library-boundaries.js";
import noTypesTypesFile from "#src/infrastructure/eslint/rules/types/no-types-types-file.js";
import relativeImportExtensionRule from "#src/infrastructure/eslint/rules/relative-imports/relative-import-extension.js";
import noRelativeInternalImportsRule from "#src/infrastructure/eslint/rules/relative-imports/no-relative-internal-imports.js";
import publicEntrypointOnly from "#src/infrastructure/eslint/rules/architecture/public-entrypoint-only.js";
import typeFileRequiresExport from "#src/infrastructure/eslint/rules/types/type-file-requires-export.js";
import typeFilesOnly from "#src/infrastructure/eslint/rules/types/type-files-only.js";
import testModuleBoundary from "#src/infrastructure/eslint/rules/tests/test-module-boundary.js";
import { lintMessageRegistry } from "#src/domain/rules/registry/index.js";
import { profileBoundaryElements } from "#src/domain/architecture/boundaries.js";
import { corePresentationDependencyPatterns, legacyPresentationDependencyPatterns, domainInfrastructureDependencyPatterns } from "#src/domain/architecture/core-boundary-contract.js";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/domain/architecture/reference.js";
import { createImportBoundaryPolicies } from "#src/infrastructure/eslint/import-boundary-policies.js";
import { repositoryLibraryIntegrations } from "#src/infrastructure/repository/library-integration-observation.js";
import { createLibraryEslintConfigs, libraryEslintPlugins } from "#src/infrastructure/eslint/library-eslint-config.js";
import { DEFAULT_PUBLIC_ENTRYPOINTS } from "#src/infrastructure/repository/module-specifier-resolver.js";
import {
  explicitExtensionOptions,
  noRelativeInternalImportsConfig,
  publicEntrypointOptions,
} from "#src/infrastructure/eslint/eslint-rule-options.js";
import { testFilePatterns } from "#src/infrastructure/repository/test-policy.js";
import { resolveClientTesting } from "#src/domain/architecture/client-testing.js";
import { normalizeRuleControls } from "#src/domain/rules/rule-controls.js";
import { adaptTypeScriptRuleConfig } from "#src/infrastructure/eslint/typescript-rule-adapter.js";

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
    ...packageLayerBoundaryRules,
    "no-self-public-entrypoint-import": noSelfPublicEntrypointImport,
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    ...libraryBoundaryRules,
    ...engineRules,
    "selector-runtime-dependencies": selectorRuntimeDependencies,
    "selector-external-effects": selectorExternalEffects,
    "selector-input-mutation": selectorInputMutation,
    ...accessRules,
    "zustand-selected": zustandSelected,
    "zustand-stable-selector": zustandStableSelector,
    "zustand-atomic-selector": zustandAtomicSelector,
    "ui-hook-placement": uiHookPlacement,
    ...localStateRules,
    ...uiModelPurityRules,
    ...coreBoundaryRules,
    ...explicitPortDependencyRules,
    ...portAdapterBoundaryRules,
    "ui-model-placement": uiModelPlacement,

    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};

/** Inspect shipped implementations without constructing config or scanning a repo. */
export function hasBuiltinEslintExecutor(executor) {
  if (executor.integration === "core-rule") return executor.provider === "eslint" &&
    ["no-control-regex", "no-restricted-syntax"].includes(executor.rule);
  const plugins = {
    ...libraryEslintPlugins,
    local: localArchitectureRules,
    "repoatlas-react-hooks": createReactProviderAdapter({ ruleControls: {}, root: process.cwd() }),
    vitest: vitestEslintPlugin,
    boundaries,
    "@typescript-eslint": tseslint.plugin,
    "relative-import-extension": { rules: { "require-extension": relativeImportExtensionRule } },
    "internal-import-alias": { rules: { "no-relative-imports": noRelativeInternalImportsRule } },
  };
  const separator = executor.rule.lastIndexOf("/");
  const namespace = executor.rule.slice(0, separator);
  const providers = {
    local: "repoatlas",
    "repoatlas-xstate": "repoatlas",
    "relative-import-extension": "repoatlas",
    "internal-import-alias": "repoatlas",
    "repoatlas-react-hooks": "eslint-plugin-react-hooks",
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
    ".repoatlas/**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
    "*.config.{cjs,cts,js,mjs,mts,ts}",
  ];
  const clientRuntimePatterns = clientRuntime
    ? compact([
        sourceModuleFiles,
        ...(clientTesting ? clientTesting.include : []),
        ...(clientTesting ? [nestedGlob(clientTesting.e2eRoot, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}")] : []),
      ])
    : [];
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
          repoatlas: {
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
  const typeScriptResolver = parserProject || applicationAlias ? {
    "import-x/resolver-next": [
      createTypeScriptImportResolver({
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
      repoatlas: {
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
      "repoatlas-react-hooks": reactHooksAdapter,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...Object.fromEntries(Object.entries(reactProviderRecommendedRules)
        .map(([name, severity]) => [`repoatlas-react-hooks/${name.slice("react-hooks/".length)}`, severity])),
      // RepoAtlas treats stale reactive dependencies as correctness errors.
      "repoatlas-react-hooks/exhaustive-deps": "error",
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
