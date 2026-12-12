import { createBaseEslintConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/base-eslint-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/adapters/out/eslint/eslint-rule-controls.js";
import { createExtensionRuleConfig } from "#src/features/analysis/infrastructure/adapters/out/eslint/extension-config.js";
import { resolvePackageTesting } from "#src/features/architecture/domain/client-testing.js";
import { architectureDecisionCatalog } from "#src/features/architecture/domain/decisions.js";
import { resolveRepositoryModel } from "#src/features/architecture/domain/repository-model.js";
import { resolveTestingSystem } from "#src/features/architecture/domain/testing-system.js";
import { validateArchitectureCatalog } from "#src/features/architecture/domain/validate-catalog.js";
import { normalizePackagePolicy } from "#src/features/configuration/domain/package-policy.js";
import { deriveApplicationTestingRoots } from "#src/features/configuration/domain/testing-policy.js";
import { createResolverContext } from "#src/features/repository/infrastructure/adapters/out/resolver-context.js";
import { defineRepoExtension } from "#src/features/rules/domain/extensions.js";
import { mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/domain/registry/inspect-rule.js";
import { lintMessageRegistry } from "#src/features/rules/domain/registry/message-registry.js";
import { normalizeRuleControls } from "#src/features/rules/domain/rule-controls.js";

validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

function asRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function scopedRuleControls(tooling, app) {
  return { ...asRecord(tooling.rules), ...asRecord(app?.rules) };
}

function configurationModel(config) {
  const { root, model: providedModel, ...authoredConfig } = config ?? {};
  void root;
  // Runtime reader metadata never substitutes for validating the authored
  // declarations. Re-resolve owners so a stale or forged cache cannot alter
  // paths, controls or the selected application.
  const model = resolveRepositoryModel(authoredConfig);
  if (providedModel !== undefined && (providedModel?.apiVersion !== model.apiVersion ||
      providedModel.fingerprint !== model.fingerprint)) {
    throw new TypeError("ESLint configuration model does not match its authored declarations. Load the current repository configuration again.");
  }
  return model;
}

function ownerContext(config, { applicationId, packageId, typescriptProject }, model = configurationModel(config)) {
  const tooling = model.tooling;
  const applications = model.applications;
  const packages = model.packages;
  const selectable = [...applications.map((entry) => ({ kind: "application", id: entry.id })),
    ...packages.map((entry) => ({ kind: "package", id: entry.id }))];

  if (applicationId !== undefined && packageId !== undefined) {
    throw new TypeError("Select one ESLint owner by applicationId or packageId, not both.");
  }
  let app = null;
  let pkg = null;
  let packageTestPlans = null;
  if (applicationId !== undefined) {
    app = applications.find((entry) => entry.id === applicationId) ?? null;
    if (!app) throw new TypeError(`Unknown ESLint applicationId "${applicationId}".`);
  } else if (packageId !== undefined) {
    pkg = packages.find((entry) => entry.id === packageId) ?? null;
    if (!pkg) throw new TypeError(`Unknown ESLint packageId "${packageId}".`);
  } else if (selectable.length === 1) {
    ({ app, pkg } = selectable[0].kind === "application"
      ? { app: applications.find((entry) => entry.id === selectable[0].id), pkg: null }
      : { app: null, pkg: packages.find((entry) => entry.id === selectable[0].id) });
  } else if (selectable.length > 1) {
    throw new TypeError("ESLint configuration for a multi-owner repository requires applicationId or packageId.");
  }
  if (app && app.profile.id !== "react-client") {
    throw new TypeError(`ESLint createConfig supports react-client applications and package policies; application "${app.id}" uses profile "${app.profile.id}". Run matlas check for generic server ESLint and native server architecture checks.`);
  }

  const repositoryRoot = config?.root ?? process.cwd();
  const paths = { ...asRecord(tooling.paths) };
  let architecture = null;
  let rules = scopedRuleControls(tooling, app);
  let packagePolicy = normalizePackagePolicy(undefined, paths.packages ?? null);
  let declaredPackageInventory = null;
  let testing = asRecord(tooling.testing);
  const testingSystem = model.testingSystem ? resolveTestingSystem(model, model.testingSystem) : null;
  if (app) {
    architecture = app.architecture ?? null;
    paths.source = app.paths?.source;
    paths.features = app.paths?.units ?? null;
    paths.tests = app.paths?.tests ?? null;
    paths.packages = tooling.paths?.packages ?? null;
    testing = deriveApplicationTestingRoots(paths, testing, app, config?.applications);
  } else if (pkg) {
    packageTestPlans = (testing.packages ?? [])
      .map((entry) => resolvePackageTesting(tooling.paths, entry))
      .filter((plan) => plan.path === pkg.root);
    paths.packages = pkg.root;
    declaredPackageInventory = packages.map((entry) => ({ root: entry.root, policy: entry.policy }));
    packagePolicy = normalizePackagePolicy({ enabled: true, defaultLayout: pkg.policy.layout,
      typeLocality: pkg.policy.typeLocality,
      packages: { [pkg.root]: {
        layout: pkg.policy.layout,
        layers: pkg.policy.layers,
        sourceEntrypoints: pkg.policy.sourceEntrypoints,
        allowedDependencies: pkg.policy.allowedDependencies,
        enforcePublicImports: pkg.policy.enforcePublicImports,
        typeLocality: pkg.policy.typeLocality,
      } },
    }, pkg.root);
  }
  return {
    ...tooling,
    root: repositoryRoot,
    architecture,
    paths,
    testing: testingSystem ? { ...testing, testingSystem } : testing,
    packageTestPlans,
    rules,
    packagePolicy,
    declaredPackageInventory,
    alias: tooling.alias,
    ignores: tooling.ignores ?? [],
    typescript: { ...asRecord(tooling.typescript),
      ...(typescriptProject === undefined ? {} : { lintProject: typescriptProject }) },
    typeLocality: asRecord(tooling.typeLocality),
    tools: asRecord(tooling.tools),
    owner: app?.owner ?? pkg?.owner ?? null,
  };
}

export function createConfig({ config = {}, applicationId, packageId, typescriptProject, extension = null, clientRuntime = true, packageRuntime = null } = {}) {
  if (extension !== null) extension = defineRepoExtension(extension);
  return ownerConfig({ effectiveConfig: ownerContext(config, { applicationId, packageId, typescriptProject }),
    extension, clientRuntime, packageRuntime });
}

/** A private, immutable input snapshot validates declarations once per worker. */
export function createConfigSession({ config, extension = null }) {
  const snapshot = structuredClone(config);
  const model = configurationModel(snapshot);
  if (extension !== null) extension = defineRepoExtension(extension);
  return ({ applicationId, packageId, typescriptProject, clientRuntime = true, packageRuntime = null }) =>
    ownerConfig({ effectiveConfig: ownerContext(snapshot, { applicationId, packageId, typescriptProject }, structuredClone(model)),
      extension, clientRuntime, packageRuntime });
}

function ownerConfig({ effectiveConfig, extension, clientRuntime, packageRuntime }) {
  const resolverContext = createResolverContext();
  const { baseConfig, extensionContext } = createBaseEslintConfig({
    effectiveConfig,
    resolverContext,
    clientRuntime,
    packageRuntime,
  });
  const extensionRuleConfig = createExtensionRuleConfig(extension?.rules ?? {});
  const configBeforeExtension = [...baseConfig, ...extensionRuleConfig.config];
  const registry = mergeRuleRegistries(lintMessageRegistry, extension?.registry ?? {});
  validateRuleConfiguration(registry, effectiveConfig.rules ?? {});
  const ruleControls = normalizeRuleControls(effectiveConfig.rules ?? {});

  if (extension?.extendConfig === undefined) {
    return applyRuleControls(configBeforeExtension, ruleControls, registry, extensionContext.repositoryRoot,
      extensionRuleConfig.bindings);
  }

  const extendedConfig = extension.extendConfig({
    config: configBeforeExtension,
    context: { ...extensionContext, ruleControls },
    registry: { ...registry, architectureMessages: registry.architecture,
      lintMessageRegistry: registry, typescriptMessages: registry.typescript },
  });
  if (!Array.isArray(extendedConfig)) throw new TypeError("monoatlas extension.extendConfig must return an ESLint config array");
  return applyRuleControls(extendedConfig, ruleControls, registry, extensionContext.repositoryRoot,
    extensionRuleConfig.bindings);
}
