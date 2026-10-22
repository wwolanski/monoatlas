import { createExtensionRuleConfig } from "#src/extension/index.js";
import {
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/registry/index.js";
import { DEFAULT_CONFIG, normalizeConfiguredTesting } from "#src/config/load-config.js";
import { architectureDecisionCatalog } from "#src/architecture/decisions.js";
import { validateArchitectureCatalog } from "#src/architecture/validate-catalog.js";
import { normalizePackagePolicy } from "#src/config/package-policy.js";
import { normalizeRuleControls } from "#src/config/rule-controls.js";
import { applyRuleControls } from "#src/config/eslint-rule-controls.js";
import { DEFAULT_TESTING_CONFIG } from "#src/testing/test-policy.js";
import { createBaseEslintConfig } from "#src/config/base-eslint-config.js";
import { resolveClientApplication, resolveApplicationPaths } from "#src/architecture/applications.js";

// The provider adapter supplies its registry; the architecture domain stays
// independent of ESLint and cannot claim checks the adapter does not expose.
validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

let resolverRunSequence = 0;

function mergeConfig(config) {
  const application = config.applications ? resolveClientApplication(config.applications) : null;
  const paths = { ...DEFAULT_CONFIG.paths, ...(application
    ? resolveApplicationPaths(config.applications, config.paths, { allowResolved: true }) : config.paths) };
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
    testing: normalizeConfiguredTesting({
      ...DEFAULT_CONFIG.testing,
      ...config.testing,
      ...(application ? { client: application.testing } : {}),
      roots: config.testing?.roots ?? DEFAULT_CONFIG.testing.roots,
      filePatterns:
        config.testing?.filePatterns ?? DEFAULT_TESTING_CONFIG.filePatterns,
      externalPatterns:
        config.testing?.externalPatterns ??
        DEFAULT_TESTING_CONFIG.externalPatterns,
      supportPatterns:
        config.testing?.supportPatterns ??
        DEFAULT_TESTING_CONFIG.supportPatterns,
    }, paths),
    tools,
  };
}

export function createConfig({ config = {}, extension = null } = {}) {
  const resolverCacheKey = ++resolverRunSequence;
  const effectiveConfig = mergeConfig(config);
  const { baseConfig, extensionContext } = createBaseEslintConfig({
    effectiveConfig,
    resolverCacheKey,
  });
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
      extensionContext.repositoryRoot,
      extensionRuleConfig.bindings,
    );
  }

  const extendedConfig = extension.extendConfig({
    config: configBeforeExtension,
    context: {
      ...extensionContext,
      ruleControls,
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
    extensionContext.repositoryRoot,
    extensionRuleConfig.bindings,
  );
}
