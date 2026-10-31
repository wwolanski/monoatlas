import { createResolverContext } from "#src/infrastructure/repository/resolver-context.js";
import { assertExplicitRepositoryConfig } from "#src/domain/configuration/explicit-config.js";
import { createExtensionRuleConfig } from "#src/infrastructure/eslint/extension-config.js";
import {
  lintMessageRegistry,
  mergeRuleRegistries,
  validateRuleConfiguration,
} from "#src/domain/rules/registry/index.js";
import { resolveRepositoryConfig } from "#src/domain/configuration/repository-config.js";
import { architectureDecisionCatalog } from "#src/domain/architecture/decisions.js";
import { validateArchitectureCatalog } from "#src/domain/architecture/validate-catalog.js";
import { normalizeRuleControls } from "#src/domain/rules/rule-controls.js";
import { applyRuleControls } from "#src/infrastructure/eslint/eslint-rule-controls.js";
import { createBaseEslintConfig } from "#src/infrastructure/eslint/base-eslint-config.js";
import { resolveClientApplication, resolveApplicationPaths } from "#src/domain/architecture/applications.js";
import { defineRepoExtension } from "#src/domain/rules/extensions.js";

// The provider adapter supplies its registry; the architecture domain stays
// independent of ESLint and cannot claim checks the adapter does not expose.
validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

function resolveExplicitConfig(config) {
  if (config.configVersion === 2) throw new TypeError("ESLint execution for configuration v2 requires the R2 per-owner executor contract; no client rules have been assigned to other profiles.");
  assertExplicitRepositoryConfig(config, { resolved: true });
  const authored = { ...config, paths: { ...config.paths }, testing: { ...config.testing }, tools: { ...config.tools, typecheck: { ...config.tools.typecheck } } };
  delete authored.root;
  if (config.applications) {
    const application = resolveClientApplication(config.applications);
    resolveApplicationPaths(config.applications, config.paths, { allowResolved: true });
    if (Object.hasOwn(config.testing, "client") &&
        JSON.stringify(config.testing.client) !== JSON.stringify(application.testing)) {
      throw new TypeError("testing.client is an internal projection and must agree with applications.<id>.testing.");
    }
    for (const key of ["source", "features", "tests"]) delete authored.paths[key];
    delete authored.testing.client;
  }
  // The singular project is an internal projection of the authored project list.
  delete authored.tools.typecheck.project;
  return resolveRepositoryConfig(authored, config.root ?? process.cwd());
}

export function createConfig({ config = {}, extension = null, clientRuntime = true, packageRuntime = null } = {}) {
  if (extension !== null) extension = defineRepoExtension(extension);
  const resolverContext = createResolverContext();
  const effectiveConfig = resolveExplicitConfig(config);
  const { baseConfig, extensionContext } = createBaseEslintConfig({
    effectiveConfig,
    resolverContext,
    clientRuntime,
    packageRuntime,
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
