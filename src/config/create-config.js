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

import noPassThroughPublicApi from "#src/eslint-rules/no-pass-through-public-api.js";
import noInternalReExports from "#src/eslint-rules/no-internal-reexports.js";
import {
  allowedPackageDependencies,
  noPrivatePackageImports,
  packageLayerBoundaries,
} from "#src/eslint-rules/package-boundaries.js";
import noRelativeInternalImports from "#src/eslint-rules/no-relative-internal-imports.js";
import noSelfPublicEntrypointImport from "#src/eslint-rules/no-self-public-entrypoint-import.js";
import noPublicApiExportAlias from "#src/eslint-rules/no-public-api-export-alias.js";
import noPublicApiWildcardExport from "#src/eslint-rules/no-public-api-wildcard-export.js";
import noTypesTypesFile from "#src/eslint-rules/no-types-types-file.js";
import relativeImportExtensionRule from "#src/eslint-rules/relative-import-extension.js";
import publicEntrypointOnly from "#src/eslint-rules/public-entrypoint-only.js";
import typeFileRequiresExport from "#src/eslint-rules/type-file-requires-export.js";
import typeFilesOnly from "#src/eslint-rules/type-files-only.js";
import testModuleBoundary from "#src/eslint-rules/test-module-boundary.js";
import { createExtensionRuleConfig } from "#src/extension/index.js";
import {
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/registry/index.js";
import {
  BOUNDARIES_RULE_NAME,
  CONTROLLED_BOUNDARIES_PLUGIN_NAME,
  CONTROLLED_BOUNDARIES_RULE_NAME,
  CONTROLLED_BOUNDARIES_WARNING_RULE_NAME,
  createControlledBoundariesPlugin,
} from "#src/config/controlled-boundaries.js";
import { DEFAULT_CONFIG } from "#src/config/load-config.js";
import { normalizeArchitecture, createReferenceArchitecture } from "#src/architecture/reference.js";
import { profileBoundaryElements, profileBoundaryPolicies } from "#src/architecture/boundaries.js";
import { architectureDecisionCatalog } from "#src/architecture/decisions.js";
import { validateArchitectureCatalog } from "#src/architecture/validate-catalog.js";
import { normalizePackagePolicy } from "#src/config/package-policy.js";
import {
  getRuleControl,
  normalizeRuleControls,
} from "#src/config/rule-controls.js";
import {
  DEFAULT_TESTING_CONFIG,
  testFilePatterns,
} from "#src/testing/test-policy.js";

const { architecture: architectureMessages, typescript: typescriptMessages } =
  lintMessageRegistry;

// The provider adapter supplies its registry; the architecture domain stays
// independent of ESLint and cannot claim checks the adapter does not expose.
validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

let resolverRunSequence = 0;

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
    "public-entrypoint-only": publicEntrypointOnly,
    "test-module-boundary": testModuleBoundary,
    "no-types-types-file": noTypesTypesFile,
    "type-file-requires-export": typeFileRequiresExport,
    "type-files-only": typeFilesOnly,
  },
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

const NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID = "IMPORT-002";
const NO_RELATIVE_INTERNAL_IMPORTS_OPTION_KEYS = new Set([
  "canonicalAlias",
  "files",
  "relativePolicy",
]);

const EXPLICIT_EXTENSION_RULE_ID = "IMPORT-001";
const EXPLICIT_EXTENSION_OPTION_KEYS = new Set([
  "assetExtensions",
  "extensionMap",
]);
const PUBLIC_ENTRYPOINT_OPTION_KEYS = new Set(["entrypoints"]);

function normalizeImportRuleFiles(value, defaultFiles) {
  if (value === undefined) return defaultFiles;
  if (!Array.isArray(value) || value.length === 0) {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files must be a non-empty array of repository-relative globs`,
    );
  }

  return value.map((pattern, index) => {
    if (typeof pattern !== "string" || pattern.trim() === "") {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must be a non-empty string`,
      );
    }
    const normalized = pattern.trim().replaceAll("\\", "/").replace(/^\.\//, "");
    if (
      normalized.startsWith("!") ||
      path.posix.isAbsolute(normalized) ||
      normalized.startsWith("//") ||
      /^[A-Za-z]:\//.test(normalized)
    ) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must be a non-negated glob relative to the repository root`,
      );
    }
    if (/(?:^|\/)\.\.(?:\/|$)/.test(normalized)) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must not escape the repository root`,
      );
    }
    const pathPrefix = normalized.split(/[?*\[\]{]/, 1)[0];
    const normalizedPrefix = path.posix.normalize(pathPrefix || ".");
    if (normalizedPrefix === ".." || normalizedPrefix.startsWith("../")) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.files[${index}] must not escape the repository root`,
      );
    }
    return normalized;
  });
}

function noRelativeInternalImportsConfig({ alias, sourceFiles, ruleControls }) {
  const control = getRuleControl(
    ruleControls,
    NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID,
  );
  for (const key of Object.keys(control.options)) {
    if (!NO_RELATIVE_INTERNAL_IMPORTS_OPTION_KEYS.has(key)) {
      throw new TypeError(
        `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }

  const canonicalAlias = control.options.canonicalAlias ?? alias;
  const normalizedAlias =
    typeof canonicalAlias === "string"
      ? canonicalAlias.trim().replace(/\/+$/, "")
      : "";
  if (
    typeof canonicalAlias !== "string" ||
    normalizedAlias === "" ||
    normalizedAlias.startsWith("/") ||
    /^\.{1,2}(?:\/|$)/.test(normalizedAlias)
  ) {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.canonicalAlias must be a non-relative, non-empty string`,
    );
  }

  const relativePolicy = control.options.relativePolicy ?? "forbid-all";
  if (!["forbid-all", "allow-within-module"].includes(relativePolicy)) {
    throw new TypeError(
      `rules.${NO_RELATIVE_INTERNAL_IMPORTS_RULE_ID}.options.relativePolicy must be "forbid-all" or "allow-within-module"`,
    );
  }

  return {
    files: normalizeImportRuleFiles(control.options.files, [sourceFiles]),
    languageOptions: {
      parser: tseslint.parser,
    },
    plugins: {
      "internal-import-alias": {
        rules: { "no-relative-imports": noRelativeInternalImports },
      },
    },
    rules: {
      "internal-import-alias/no-relative-imports": [
        "error",
        { canonicalAlias: normalizedAlias, relativePolicy },
      ],
    },
  };
}

function explicitExtensionOptions(ruleControls) {
  const control = getRuleControl(ruleControls, EXPLICIT_EXTENSION_RULE_ID);
  for (const key of Object.keys(control.options)) {
    if (!EXPLICIT_EXTENSION_OPTION_KEYS.has(key)) {
      throw new TypeError(
        `rules.${EXPLICIT_EXTENSION_RULE_ID}.options has unknown key "${key}"`,
      );
    }
  }

  const { assetExtensions, extensionMap } = control.options;
  if (assetExtensions !== undefined && assetExtensions !== "preserve") {
    throw new TypeError(
      `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.assetExtensions must be "preserve"`,
    );
  }
  if (
    extensionMap !== undefined &&
    (extensionMap === null ||
      typeof extensionMap !== "object" ||
      Array.isArray(extensionMap) ||
      Object.keys(extensionMap).length === 0)
  ) {
    throw new TypeError(
      `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.extensionMap must be a non-empty mapping`,
    );
  }
  for (const [sourceExtension, specifierExtension] of Object.entries(
    extensionMap ?? {},
  )) {
    if (
      !/^\.[A-Za-z0-9]+$/.test(sourceExtension) ||
      typeof specifierExtension !== "string" ||
      !/^\.[A-Za-z0-9]+$/.test(specifierExtension)
    ) {
      throw new TypeError(
        `rules.${EXPLICIT_EXTENSION_RULE_ID}.options.extensionMap must map dot-prefixed source extensions to dot-prefixed specifier extensions`,
      );
    }
  }

  return {
    ...(extensionMap === undefined ? {} : { extensionMap }),
    ...(assetExtensions === undefined ? {} : { assetExtensions }),
  };
}

function publicEntrypointOptions(ruleControls, ruleId) {
  const control = getRuleControl(ruleControls, ruleId);
  for (const key of Object.keys(control.options)) {
    if (!PUBLIC_ENTRYPOINT_OPTION_KEYS.has(key)) {
      throw new TypeError(`rules.${ruleId}.options has unknown key "${key}"`);
    }
  }
  const { entrypoints } = control.options;
  if (entrypoints === undefined) return {};
  if (!Array.isArray(entrypoints) || entrypoints.length === 0) {
    throw new TypeError(
      `rules.${ruleId}.options.entrypoints must be a non-empty array`,
    );
  }
  const normalized = entrypoints.map((entrypoint, index) => {
    if (typeof entrypoint !== "string" || entrypoint.trim() === "") {
      throw new TypeError(
        `rules.${ruleId}.options.entrypoints[${index}] must be a non-empty string`,
      );
    }
    const sourceValue = entrypoint.trim().replaceAll("\\", "/").replace(/^\.\//, "");
    const value = path.posix.normalize(sourceValue);
    if (
      path.posix.isAbsolute(value) ||
      /^[A-Za-z]:\//.test(value) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(sourceValue) ||
      value === "."
    ) {
      throw new TypeError(
        `rules.${ruleId}.options.entrypoints[${index}] must be relative to a module root`,
      );
    }
    return value;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new TypeError(
      `rules.${ruleId}.options.entrypoints must not contain duplicates`,
    );
  }
  return { entrypoints: normalized };
}

function mergeConfig(config) {
  const paths = { ...DEFAULT_CONFIG.paths, ...config.paths };
  const typescriptProjects = config.typescript?.projects ??
    [paths.tsconfig].filter(Boolean);
  const lintProject = config.typescript?.lintProject ??
    typescriptProjects[0] ??
    null;
  const configuredTypecheck = config.tools?.typecheck ?? {};
  const configuredKnip = config.tools?.knip ?? {};
  const tools = {
    eslint: {
      ...DEFAULT_CONFIG.tools.eslint,
      ...(config.tools?.eslint ?? {}),
    },
    typecheck: {
      ...DEFAULT_CONFIG.tools.typecheck,
      ...configuredTypecheck,
      project: Object.hasOwn(configuredTypecheck, "project")
        ? configuredTypecheck.project
        : paths.tsconfig,
      projects: Object.hasOwn(configuredTypecheck, "projects")
        ? configuredTypecheck.projects
        : Object.hasOwn(configuredTypecheck, "project")
          ? [configuredTypecheck.project].filter(Boolean)
          : typescriptProjects,
    },
    knip: {
      ...DEFAULT_CONFIG.tools.knip,
      ...configuredKnip,
      project: Object.hasOwn(configuredKnip, "project")
        ? configuredKnip.project
        : paths.tsconfig,
    },
    output: {
      ...DEFAULT_CONFIG.tools.output,
      ...(config.tools?.output ?? {}),
    },
  };
  return {
    ...DEFAULT_CONFIG,
    ...config,
    paths,
    packagePolicy: normalizePackagePolicy(config.packagePolicy, paths.packages),
    ignores: config.ignores ?? [...DEFAULT_CONFIG.ignores],
    typescript: {
      ...DEFAULT_CONFIG.typescript,
      ...config.typescript,
      manifest:
        config.typescript?.manifest ?? [...DEFAULT_CONFIG.typescript.manifest],
      defaultProjectFiles:
        config.typescript?.defaultProjectFiles ??
        [...DEFAULT_CONFIG.typescript.defaultProjectFiles],
      projects: typescriptProjects,
      lintProject,
    },
    testing: {
      ...DEFAULT_CONFIG.testing,
      ...config.testing,
      roots: config.testing?.roots ?? DEFAULT_CONFIG.testing.roots,
      filePatterns:
        config.testing?.filePatterns ?? DEFAULT_TESTING_CONFIG.filePatterns,
      externalPatterns:
        config.testing?.externalPatterns ??
        DEFAULT_TESTING_CONFIG.externalPatterns,
      supportPatterns:
        config.testing?.supportPatterns ??
        DEFAULT_TESTING_CONFIG.supportPatterns,
    },
    tools,
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isMessageDefinition(value) {
  return (
    isRecord(value) &&
    typeof value.message === "string" &&
    Array.isArray(value.executors)
  );
}

function collectDefinitions(value, definitions = [], seen = new Set()) {
  if (!isRecord(value) || seen.has(value)) return definitions;
  seen.add(value);

  if (isMessageDefinition(value)) {
    definitions.push(value);
    return definitions;
  }

  for (const child of Object.values(value)) {
    collectDefinitions(child, definitions, seen);
  }
  return definitions;
}

function collectConfiguredRuleNames(config) {
  const names = new Set();
  for (const entry of config) {
    if (!isRecord(entry?.rules)) continue;
    for (const ruleName of Object.keys(entry.rules)) names.add(ruleName);
  }
  return names;
}

function collectRuleBindings(registry) {
  const bindings = new Map();
  for (const definition of collectDefinitions(registry)) {
    if (typeof definition.code !== "string" || definition.code === "") continue;
    const ruleNames = new Set();
    for (const executor of definition.executors) {
      if (typeof executor?.rule === "string" && executor.rule !== "") {
        ruleNames.add(executor.rule);
      }
    }
    if (ruleNames.size > 0) bindings.set(definition.code, ruleNames);
  }
  return bindings;
}

function actualRuleName(ruleName) {
  return ruleName === BOUNDARIES_RULE_NAME
    ? CONTROLLED_BOUNDARIES_RULE_NAME
    : ruleName;
}

function addRuleBindingAliases(bindings, configuredRuleNames) {
  const actualBindings = new Map();
  for (const [code, ruleNames] of bindings) {
    const names = new Set();
    for (const ruleName of ruleNames) {
      names.add(actualRuleName(ruleName));
      // Keep the executor's original name as an accepted control identifier.
      // It is useful to users who read the registry before inspecting the
      // generated flat config.
      if (configuredRuleNames.has(ruleName)) names.add(ruleName);
    }
    actualBindings.set(code, names);
  }
  return actualBindings;
}

function mergeRuleBindings(registryBindings, extensionBindings) {
  const merged = new Map();
  for (const [ruleId, ruleNames] of registryBindings) {
    merged.set(ruleId, new Set(ruleNames));
  }
  for (const [ruleId, ruleNames] of extensionBindings) {
    const names = merged.get(ruleId) ?? new Set();
    for (const ruleName of ruleNames) names.add(ruleName);
    merged.set(ruleId, names);
  }
  return merged;
}

function validateRuleControlIds(ruleControls, configuredRuleNames, bindings) {
  const known = new Set(configuredRuleNames);
  // The source executor name remains a supported public control alias even
  // after the final flat config swaps it for the per-policy wrapper rule.
  known.add(BOUNDARIES_RULE_NAME);
  known.add(CONTROLLED_BOUNDARIES_RULE_NAME);
  known.add(CONTROLLED_BOUNDARIES_WARNING_RULE_NAME);
  for (const ruleNames of bindings.values()) {
    for (const ruleName of ruleNames) known.add(ruleName);
  }

  for (const ruleId of Object.keys(ruleControls)) {
    if (known.has(ruleId) || bindings.has(ruleId)) continue;
    throw new Error(
      `Unknown RepoAtlas rule identifier "${ruleId}" in config.rules. ` +
        "Use a registered rule code or an ESLint rule name present in the generated config.",
    );
  }
}

function controlledBoundariesConfig(config, { ruleControls, repositoryRoot }) {
  const plugin = createControlledBoundariesPlugin({
    ruleControls,
    root: repositoryRoot,
  });

  return config.map((entry) => {
    if (!isRecord(entry)) return entry;

    const originalRule = entry.rules?.[BOUNDARIES_RULE_NAME];
    const alreadyControlledRule =
      entry.rules?.[CONTROLLED_BOUNDARIES_RULE_NAME];
    const dependenciesRule = alreadyControlledRule ?? originalRule;
    if (dependenciesRule === undefined) return entry;

    return {
      ...entry,
      plugins: {
        ...(entry.plugins ?? {}),
        [CONTROLLED_BOUNDARIES_PLUGIN_NAME]: plugin,
      },
      rules: {
        ...entry.rules,
        [CONTROLLED_BOUNDARIES_RULE_NAME]: dependenciesRule,
        [CONTROLLED_BOUNDARIES_WARNING_RULE_NAME]: Array.isArray(dependenciesRule)
          ? ["warn", ...dependenciesRule.slice(1)]
          : "warn",
        ...(originalRule === undefined
          ? {}
          : { [BOUNDARIES_RULE_NAME]: undefined }),
      },
    };
  });
}

function removeUndefinedRuleEntries(config) {
  return config.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = Object.fromEntries(
      Object.entries(entry.rules).filter(([, value]) => value !== undefined),
    );
    return { ...entry, rules };
  });
}

function addRuleOverrides(config, ruleControls, ruleBindings, repositoryRoot) {
  const configuredRuleNames = collectConfiguredRuleNames(config);
  const overrides = [];

  for (const ruleId of Object.keys(ruleControls)) {
    const control = getRuleControl(ruleControls, ruleId);
    if (!control.enabled || control.exceptions.length === 0) continue;

    const ruleNames = ruleBindings.get(ruleId) ?? new Set([ruleId]);
    // boundaries/dependencies is controlled inside the wrapper because one
    // invocation contains policies belonging to many independent rule codes.
    const effectiveRuleNames = [...ruleNames].filter(
      (ruleName) =>
        configuredRuleNames.has(ruleName) &&
        ruleName !== CONTROLLED_BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_WARNING_RULE_NAME &&
        ruleName !== BOUNDARIES_RULE_NAME,
    );

    for (const ruleName of effectiveRuleNames) {
      overrides.push({
        files: [...control.exceptions],
        rules: { [ruleName]: "off" },
      });
    }
  }

  return overrides.length > 0 ? [...config, ...overrides] : config;
}

function eslintSeverity(severity) {
  if (severity === "info" || severity === "warning") return "warn";
  return severity;
}

function applyConfiguredSeverities(config, ruleControls, ruleBindings) {
  const configuredRuleNames = collectConfiguredRuleNames(config);
  const severities = new Map();
  for (const ruleId of Object.keys(ruleControls)) {
    const control = getRuleControl(ruleControls, ruleId);
    if (!control.enabled || control.severity === null) continue;
    const ruleNames = ruleBindings.get(ruleId) ?? new Set([ruleId]);
    for (const ruleName of ruleNames) {
      if (
        configuredRuleNames.has(ruleName) &&
        ruleName !== BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_RULE_NAME &&
        ruleName !== CONTROLLED_BOUNDARIES_WARNING_RULE_NAME
      ) {
        severities.set(ruleName, eslintSeverity(control.severity));
      }
    }
  }

  if (severities.size === 0) return config;
  return config.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = { ...entry.rules };
    for (const [ruleName, severity] of severities) {
      if (!Object.hasOwn(rules, ruleName)) continue;
      const current = rules[ruleName];
      rules[ruleName] = Array.isArray(current)
        ? [severity, ...current.slice(1)]
        : severity;
    }
    return { ...entry, rules };
  });
}

function applyRuleControls(
  config,
  ruleControls,
  registry,
  repositoryRoot,
  extensionBindings = new Map(),
) {
  const withControlledBoundaries = removeUndefinedRuleEntries(
    controlledBoundariesConfig(config, { ruleControls, repositoryRoot }),
  );
  const configuredRuleNames = collectConfiguredRuleNames(
    withControlledBoundaries,
  );
  const ruleBindings = mergeRuleBindings(
    addRuleBindingAliases(collectRuleBindings(registry), configuredRuleNames),
    extensionBindings,
  );

  validateRuleControlIds(ruleControls, configuredRuleNames, ruleBindings);

  const disabledRuleNames = new Set();
  for (const [ruleId, control] of Object.entries(ruleControls)) {
    if (control.enabled) continue;
    const ruleNames = ruleBindings.get(ruleId) ?? new Set([ruleId]);
    for (const ruleName of ruleNames) {
      if (
        ruleName === BOUNDARIES_RULE_NAME ||
        ruleName === CONTROLLED_BOUNDARIES_RULE_NAME ||
        ruleName === CONTROLLED_BOUNDARIES_WARNING_RULE_NAME
      )
        continue;
      disabledRuleNames.add(ruleName);
    }
  }

  const severityConfig = applyConfiguredSeverities(
    withControlledBoundaries,
    ruleControls,
    ruleBindings,
  );
  const disabledConfig = severityConfig.map((entry) => {
    if (!isRecord(entry?.rules)) return entry;
    const rules = { ...entry.rules };
    for (const ruleName of disabledRuleNames) {
      if (Object.hasOwn(rules, ruleName)) rules[ruleName] = "off";
    }
    return { ...entry, rules };
  });

  return addRuleOverrides(
    disabledConfig,
    ruleControls,
    ruleBindings,
    repositoryRoot,
  );
}

export function createConfig({ config = {}, extension = null } = {}) {
  const resolverCacheKey = ++resolverRunSequence;
  const effectiveConfig = mergeConfig(config);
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
  const aliasPath = (suffix) => `${alias}/${suffix}`;
  const sourceFiles = nestedGlob(source, "**/*.{js,jsx,ts,tsx}");
  const sourceModuleFiles = nestedGlob(
    source,
    "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
  );
  const packageFiles = nestedGlob(packages, "**/*.{cjs,cts,js,jsx,mjs,mts,ts,tsx}");
  const sourceTypeScriptFiles = nestedGlob(source, "**/*.{ts,tsx}");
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
  const featureIndexConfig = features
    ? {
        files: [nestedGlob(features, "*/index.{cjs,cts,js,jsx,mjs,mts,ts,tsx}")],
        settings: {
          repoatlas: {
            resolverCacheKey,
            root: repositoryRoot,
            alias,
            paths: { source, features, packages, tests },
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
            packagePolicy: effectiveConfig.packagePolicy,
            testing,
          },
        },
        plugins: { local: localArchitectureRules },
        rules: {
          "local/public-entrypoint-only": [
            "error",
            publicEntrypointOptions(effectiveConfig.rules, "ARCH-007"),
          ],
          "local/test-module-boundary": [
            "error",
            publicEntrypointOptions(effectiveConfig.rules, "ARCH-007"),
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
        packagePolicy: effectiveConfig.packagePolicy,
        testing,
      },
      ...typeScriptResolver,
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
      "local/no-self-public-entrypoint-import": [
        "error",
        publicEntrypointOptions(effectiveConfig.rules, "ARCH-020"),
      ],
      "local/public-entrypoint-only": [
        "error",
        publicEntrypointOptions(effectiveConfig.rules, "ARCH-007"),
      ],
      "local/test-module-boundary": [
        "error",
        publicEntrypointOptions(effectiveConfig.rules, "ARCH-007"),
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
  ...(featureIndexConfig ? [featureIndexConfig] : []),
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
            {
              from: {
                element: {
                  type: "feature-module",
                  fileInternalPath: "index.{cjs,cts,js,jsx,mjs,mts,ts,tsx}",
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
              from: { element: { type: "shared" } },
              disallow: { to: { element: { type: featureElementTypes } } },
              message: architectureMessages.sharedToFeature.message,
            },
            {
              from: { element: { type: "shared" } },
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
    files: ["**/*.{js,jsx}"],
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
      ...js.configs.recommended.rules,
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
    files: ["**/*.{js,jsx,ts,tsx}"],
    settings: { react: { version: "detect" } },
    plugins: {
      react,
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs["jsx-runtime"].rules,
      ...reactHooks.configs.recommended.rules,
      "react/jsx-no-target-blank": "off",
      "react-refresh/only-export-components": [
        "error",
        { allowConstantExport: true },
      ],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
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
  ];

  const extensionRuleConfig = createExtensionRuleConfig(extension?.rules ?? {});
  const configBeforeExtension = [
    ...baseConfig,
    ...extensionRuleConfig.config,
  ];
  const extensionRegistry = extension?.registry ?? {};
  const registry = mergeRuleRegistries(lintMessageRegistry, extensionRegistry);
  validateRuleConfiguration(registry, effectiveConfig.rules ?? {});
  const ruleControls = normalizeRuleControls(effectiveConfig.rules ?? {});

  if (extension?.extendConfig === undefined) {
    return applyRuleControls(
      configBeforeExtension,
      ruleControls,
      registry,
      repositoryRoot,
      extensionRuleConfig.bindings,
    );
  }

  const extendedConfig = extension.extendConfig({
    config: configBeforeExtension,
    context: {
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
      ruleControls,
      source,
      sourceFiles,
      testOnlyFilePatterns,
      tests,
    },
    registry: {
      ...registry,
      architectureMessages: registry.architecture,
      lintMessageRegistry: registry,
      typescriptMessages: registry.typescript,
    },
  });

  if (!Array.isArray(extendedConfig)) {
    throw new TypeError("repoatlas extension.extendConfig must return an ESLint config array");
  }

  return applyRuleControls(
    extendedConfig,
    ruleControls,
    registry,
    repositoryRoot,
    extensionRuleConfig.bindings,
  );
}
