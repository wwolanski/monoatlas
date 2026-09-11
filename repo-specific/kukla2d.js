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

import noPassThroughPublicApi from "../src/eslint-rules/no-pass-through-public-api.js";
import noInternalReExports from "../src/eslint-rules/no-internal-reexports.js";
import noPublicApiExportAlias from "../src/eslint-rules/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "../src/eslint-rules/no-public-api-wildcard-export.js";
import noTypesTypesFile from "../src/eslint-rules/no-types-types-file.js";
import relativeImportExtensionRule from "../src/eslint-rules/relative-import-extension.js";
import typeFileRequiresExport from "../src/eslint-rules/type-file-requires-export.js";
import typeFilesOnly from "../src/eslint-rules/type-files-only.js";
import {
  architectureMessages,
  repositoryPolicyMessages,
  typescriptMessages,
} from "../src/registry/index.js";
import { DEFAULT_CONFIG } from "../src/config/load-config.js";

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
    "no-pass-through-public-api": noPassThroughPublicApi,
    "no-public-api-export-alias": noPublicApiExportAlias,
    "no-public-api-wildcard-export": noPublicApiWildcardExport,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
};

function normalizePath(value) {
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  return normalized.replace(/\/$/, "") || ".";
}

function mergeConfig(config) {
  return {
    ...DEFAULT_CONFIG,
    ...config,
    paths: { ...DEFAULT_CONFIG.paths, ...config.paths },
    ignores: config.ignores ?? [...DEFAULT_CONFIG.ignores],
    typescript: {
      ...DEFAULT_CONFIG.typescript,
      ...config.typescript,
      manifest:
        config.typescript?.manifest ?? [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles:
        config.typescript?.defaultProjectFiles ??
        [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
    },
  };
}

export function createKukla2dConfig(config = {}) {
  const effectiveConfig = mergeConfig(config);
  const { paths, typescript } = effectiveConfig;
  const source = normalizePath(paths.source);
  const features = normalizePath(paths.features);
  const packages = normalizePath(paths.packages);
  const tests = normalizePath(paths.tests);
  const alias = normalizePath(effectiveConfig.alias);
  const repositoryRoot = effectiveConfig.root ?? process.cwd();
  const aliasPath = (suffix) => `${alias}/${suffix}`;
  const sourceFiles = `${source}/**/*.{js,jsx,ts,tsx}`;
  const packageFiles = `${packages}/**/*.{js,jsx,ts,tsx}`;
  const sourceTypeScriptFiles = `${source}/**/*.{ts,tsx}`;
  const packageTypeScriptFiles = `${packages}/**/*.{ts,tsx}`;
  const testOnlyFilePatterns = [
    `${tests}/**/*.{js,jsx,ts,tsx}`,
    "**/__tests__/**/*.{js,jsx,ts,tsx}",
    "**/{test,tests,fixtures,mocks,__mocks__,testing}/**/*.{js,jsx,ts,tsx}",
    "**/*.{test,spec}.{js,jsx,ts,tsx}",
  ];
  const featurePath = (suffix) => `${features}/*/${suffix}`;
  const includeRepoSpecific = effectiveConfig.includeRepoSpecific !== false;
  const tsManifest = typescript.manifest;
  const defaultProjectFiles = typescript.defaultProjectFiles;

  return [
  {
    ignores: effectiveConfig.ignores,
  },
  {
    files: [sourceFiles, packageFiles],
    ignores: [`${source}/io/live2d/**`, `${packages}/adapters/live2d/**`],
    settings: {
      repoatlas: {
        root: repositoryRoot,
        alias,
        paths: { source, features, packages, tests },
      },
      "import-x/resolver-next": [
        createTypeScriptImportResolver({
          extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
          project: path.resolve(repositoryRoot, paths.tsconfig),
        }),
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
            ...(includeRepoSpecific
              ? [
                  {
                    pattern: "@kukla2d/**",
                    group: "external",
                    position: "after",
                  },
                ]
              : []),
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
      "relative-import-extension/require-extension": "error",
      "id-denylist": ["error", "ed", "proj", "anim", "kfOv", "drOv"],
    },
  },
  {
    files: [`${features}/*/index.{ts,tsx,js,jsx}`],
    plugins: { local: localArchitectureRules },
    rules: {
      "local/no-pass-through-public-api": "error",
      "local/no-public-api-export-alias": "error",
      "local/no-public-api-wildcard-export": "error",
    },
  },
  {
    files: [sourceFiles, packageFiles],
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
          pattern: featurePath("components"),
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "feature-ui",
          pattern: featurePath("overlays"),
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
          pattern: `${features}/*`,
          capture: ["feature"],
          partialMatch: false,
        },
        {
          type: "shared-domain",
          pattern: `${source}/domain`,
          partialMatch: false,
        },
        {
          type: "app-composition",
          pattern: `${source}/app`,
          partialMatch: false,
        },
        {
          type: "shared-ui",
          pattern: `${source}/components/ui`,
          partialMatch: false,
        },
        {
          type: "src-support",
          pattern: source,
          partialMatch: false,
        },
        ...(includeRepoSpecific
          ? [
              {
                type: "workspace-package-contract-consumer",
                pattern: [
                  `${packages}/engine/src`,
                  `${packages}/platform-browser/src`,
                ],
                partialMatch: false,
              },
              {
                type: "workspace-package-isolated",
                pattern: [
                  `${packages}/application/src`,
                  `${packages}/contracts/src`,
                  `${packages}/document/src`,
                  `${packages}/math2d/src`,
                  `${packages}/modular-sprite-schema/src`,
                  `${packages}/adapters/*/src`,
                ],
                partialMatch: false,
              },
            ]
          : []),
      ],
      "boundaries/files": testOnlyFilePatterns.map((pattern) => ({
        category: "test-only",
        pattern,
      })),
      "import/resolver": {
        typescript: {
          extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"] },
          project: path.resolve(repositoryRoot, paths.tsconfig),
        },
      },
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
            {
              from: { element: { type: featureElementTypes } },
              disallow: {
                to: {
                  element: {
                    type: [
                      "feature-domain",
                      "feature-application",
                      "feature-infrastructure",
                      "feature-ui",
                      "feature-composition",
                    ],
                    captured: { feature: "!{{from.element.captured.feature}}" },
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            {
              from: { element: { type: featureElementTypes } },
              disallow: {
                to: {
                  element: {
                    type: "feature-module",
                    captured: { feature: "!{{from.element.captured.feature}}" },
                    fileInternalPath: "!index.ts",
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            {
              from: {
                element: {
                  type: ["src-support", "shared-domain", "shared-ui"],
                },
              },
              disallow: {
                to: {
                  element: {
                    type: [
                      "feature-domain",
                      "feature-application",
                      "feature-infrastructure",
                      "feature-ui",
                      "feature-composition",
                    ],
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            {
              from: {
                element: {
                  type: ["src-support", "shared-domain", "shared-ui"],
                },
              },
              disallow: {
                to: {
                  element: {
                    type: "feature-module",
                    fileInternalPath: "!index.ts",
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            {
              from: { element: { type: "app-composition" } },
              disallow: {
                to: {
                  element: {
                    type: [
                      "feature-domain",
                      "feature-application",
                      "feature-ui",
                      "feature-composition",
                    ],
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            {
              from: { element: { type: "app-composition" } },
              disallow: {
                to: {
                  element: {
                    type: "feature-module",
                    fileInternalPath: "!index.ts",
                  },
                },
              },
              message: architectureMessages.crossModuleDeepImport.message,
            },
            ...(includeRepoSpecific
              ? [{
              from: {
                file: { path: `${source}/app/layout/components/EditorModals.jsx` },
              },
              allow: {
                dependency: {
                  source: [
                    aliasPath("features/export/components/ExportModal"),
                    aliasPath("features/modular-sprite/wizard"),
                    aliasPath("features/preferences/components/PreferencesModal"),
                    aliasPath("features/projects/components/LoadModal"),
                    aliasPath("features/projects/components/SaveModal"),
                  ],
                },
              },
              }]
              : []),
            {
              from: {
                element: {
                  type: "feature-module",
                  fileInternalPath: "index.ts",
                },
              },
              dependency: { nodeKind: "export" },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.publicInfrastructureExport.message,
            },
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
                  type: ["src-support", "shared-domain", "shared-ui"],
                },
              },
              disallow: { to: { element: { type: "feature-infrastructure" } } },
              message: architectureMessages.privateInfrastructure.message,
            },
            ...(includeRepoSpecific
              ? [{
              from: { element: { type: ["feature-domain", "shared-domain"] } },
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
              from: { element: { type: ["feature-domain", "shared-domain"] } },
              disallow: {
                to: {
                  module: {
                    origin: "external",
                    source: [
                      "@kukla2d/adapter-*",
                      "@kukla2d/platform-browser",
                      "ag-psd",
                      "gifenc",
                      "jszip",
                      "phaser",
                      "phaser/**",
                      "pixi-viewport",
                      "pixi.js",
                      "pixi.js/**",
                    ],
                  },
                },
              },
              message:
                architectureMessages.domainToInfrastructureFramework.message,
              }]
              : []),
            {
              from: { element: { type: ["feature-domain", "shared-domain"] } },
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
            ...(includeRepoSpecific
              ? [{
              from: {
                element: {
                  type: "feature-domain",
                  captured: { feature: "canvas" },
                },
              },
              disallow: { dependency: { source: aliasPath("contexts/**") } },
              message: architectureMessages.domainToUi.message,
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: {
                element: {
                  type: "feature-domain",
                  captured: { feature: "canvas" },
                },
              },
              disallow: { dependency: { source: aliasPath("io/**") } },
              message:
                architectureMessages.domainToInfrastructureFramework.message,
              }]
              : []),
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
            ...(includeRepoSpecific
              ? [{
              from: {
                file: {
                  path: `${features}/modular-sprite/components/ModularSpriteWizard.tsx`,
                },
              },
              allow: { to: { element: { type: "feature-composition" } } },
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: {
                element: {
                  type: [
                    "feature-application",
                    "feature-infrastructure",
                    "feature-ui",
                  ],
                  captured: { feature: "modular-sprite" },
                },
              },
              disallow: { dependency: { source: aliasPath("store/**") } },
              message:
                repositoryPolicyMessages.modularSpriteToGlobalStore.message,
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: { element: { type: "workspace-package-isolated" } },
              disallow: { dependency: { source: "@kukla2d/**" } },
              message:
                repositoryPolicyMessages.workspacePackageDependency.message,
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: {
                element: { type: "workspace-package-contract-consumer" },
              },
              disallow: {
                dependency: {
                  source: ["@kukla2d/!(contracts)", "@kukla2d/!(contracts)/**"],
                },
              },
              message:
                repositoryPolicyMessages.workspacePackageDependency.message,
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: { element: { type: ["app-composition", "feature-ui"] } },
              disallow: {
                dependency: {
                  source: [
                    aliasPath("components/!(ui)"),
                    aliasPath("components/!(ui)/**"),
                  ],
                },
              },
              message: repositoryPolicyMessages.legacyFeatureComponent.message,
              }]
              : []),
            ...(includeRepoSpecific
              ? [{
              from: {
                element: {
                  type: "feature-ui",
                  captured: { feature: "canvas" },
                },
              },
              disallow: {
                dependency: {
                  source: [
                    aliasPath("io/psd"),
                    aliasPath("io/psd/**"),
                    aliasPath("io/projectFile"),
                    aliasPath("io/projectFile/**"),
                  ],
                },
              },
              message: repositoryPolicyMessages.canvasUiToLegacyIo.message,
              }]
              : []),
            {
              disallow: { to: { file: { categories: "test-only" } } },
              message: architectureMessages.productionToTests.message,
            },
          ],
        },
      ],
    },
  },
  ...(includeRepoSpecific
    ? [
        {
    files: [
      `${source}/domain/**/*.{js,jsx,ts,tsx}`,
      `${features}/*/domain/**/*.{js,jsx,ts,tsx}`,
    ],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          globals: ["window", "document", "Worker", "Image"].map((name) => ({
            name,
            message: repositoryPolicyMessages.domainBrowserGlobal.message,
          })),
        },
      ],
    },
        },
        {
    files: [`${features}/canvas/**/*.{js,jsx,ts,tsx}`],
    rules: {
      "max-lines": [
        "error",
        {
          max: 1000,
          skipBlankLines: false,
          skipComments: false,
        },
      ],
    },
        },
      ]
    : []),
  {
    // TYPE-002/006/007 describe local production module boundaries. TYPE-001,
    // TYPE-003 and TYPE-004 require the repository-wide type-locality checker.
    // executable TypeScript contract fixtures under test/types are kept out
    // of this production-only policy block.
    files: [sourceTypeScriptFiles, packageTypeScriptFiles],
    ignores: [`${source}/io/live2d/**`, `${packages}/adapters/live2d/**`],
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
  {
    // TypeScript fixtures are lint-staged source files, but they are not
    // production modules and therefore intentionally bypass production rules.
    files: [`${tests}/fixtures/**/*.{ts,tsx}`],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
      },
    },
  },
  {
    files: ["**/*.{js,jsx}"],
    languageOptions: {
      ecmaVersion: "latest",
      globals: { ...globals.browser, __APP_VERSION__: "readonly" },
      parserOptions: {
        ecmaVersion: "latest",
        ecmaFeatures: { jsx: true },
        sourceType: "module",
      },
    },
    settings: { react: { version: "detect" } },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...js.configs.recommended.rules,
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...reactHooks.configs.recommended.rules,
      "react/jsx-no-target-blank": "off",
      "react-refresh/only-export-components": [
        "error",
        { allowConstantExport: true },
      ],
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: [
      `${source}/components/**/*.{js,jsx}`,
      `${source}/app/providers/**/*.{js,jsx}`,
      `${features}/canvas/**/*.{js,jsx}`,
      `${features}/*/components/**/*.{js,jsx}`,
    ],
    rules: {
      "react/prop-types": "off",
    },
  },
  {
    files: [
      "scripts/**/*.{js,mjs,mts}",
      "repoatlas-lint-rules/**/*.js",
      "repoatlas-lint-rules/**/*.mjs",
      "*.config.js",
    ],
    languageOptions: {
      globals: globals.node,
    },
  },
  ...tseslint.config({
    files: tsManifest,
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: defaultProjectFiles,
          defaultProject: paths.tsconfig,
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 21,
        },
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
    },
  }),
  ];
}
