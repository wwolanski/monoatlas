import { createBaseEslintConfig } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { createExtensionRuleConfig } from "#src/features/analysis/infrastructure/eslint/extension-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createPortableEslintConfigs } from "#src/features/analysis/infrastructure/eslint/portable-eslint-config.js";
import type { RepositoryModel, RepositoryModelConfig, PackageTestingOptions } from "#src/features/architecture/index.js";
import {
  architectureDecisionCatalog, resolvePackageTesting, resolveRepositoryModel, resolveTestingSystem,
  validateArchitectureCatalog,
} from "#src/features/architecture/index.js";
import { deriveApplicationTestingRoots, normalizePackagePolicy } from "#src/features/configuration/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { defineRepoExtension, mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});

interface OwnerOptions {
  applicationId?: string;
  packageId?: string;
  typescriptProject?: string | null;
  clientRuntime?: boolean;
  packageRuntime?: { files: string[]; capabilities: readonly string[]; nonProduction?: boolean }[] | null;
}
interface ConfigOptions extends OwnerOptions {
  config?: object;
  extension?: object | null;
}
type ConfigMetadata = { root?: string; model?: RepositoryModel; applications?: RepositoryModelConfig["applications"] };
type Tooling = RepositoryModel["tooling"] & {
  paths: Record<string, string | null> & { source: string };
  alias: string;
  testing: Parameters<typeof deriveApplicationTestingRoots>[1] & { supportPatterns: string[]; packages?: PackageTestingOptions[] };
  typescript: { manifest: string[]; lintProject?: string | null };
  ignores: string[];
  scaffolding?: object;
};
function asRecord<T extends object>(value: T): T;
function asRecord(value: unknown): object;
function asRecord(value: unknown): object {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function scopedRuleControls(tooling: Tooling, app: RepositoryModel["applications"][number] | null | undefined) {
  return { ...asRecord(tooling.rules), ...asRecord(app?.rules) };
}

function configurationModel(config: ConfigMetadata) {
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

function ownerContext(config: ConfigMetadata, { applicationId, packageId, typescriptProject }: OwnerOptions, model = configurationModel(config)) {
  const tooling = model.tooling as Tooling;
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
  const rules = scopedRuleControls(tooling, app);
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
    testing = deriveApplicationTestingRoots(paths, testing, app, config?.applications) as Tooling["testing"];
  } else if (pkg) {
    packageTestPlans = (testing.packages ?? [])
      .map((entry) => resolvePackageTesting(tooling.paths, entry))
      .filter((plan) => plan.path === pkg.root);
    paths.packages = pkg.root;
    declaredPackageInventory = packages.map((entry) => ({ root: entry.root, policy: entry.policy }));
    packagePolicy = normalizePackagePolicy({ enabled: pkg.policy.enabled,
      ...(pkg.policy.layout === "feature-layered" ? {} : { defaultLayout: pkg.policy.layout }),
      typeLocality: pkg.policy.typeLocality,
      packages: { [pkg.root]: {
        layout: pkg.policy.layout,
        features: pkg.policy.features,
        portsAndAdapters: pkg.policy.portsAndAdapters,
        portsAndAdaptersLayout: pkg.policy.portsAndAdaptersLayout,
        facade: pkg.policy.facade,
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
    pkg,
    toolingEntries: pkg ? model.workspaces[pkg.workspaceId]?.toolingEntries : undefined,
    sourceLint: pkg ? pkg.policy.sourceLint ?? pkg.policy.enabled : true,
  };
}

export type EffectiveConfig = ReturnType<typeof ownerContext>;
export function createConfig({ config = {}, applicationId, packageId, typescriptProject, extension = null, clientRuntime = true, packageRuntime = null }: ConfigOptions = {}): Linter.Config[] {
  const normalizedExtension = extension === null ? null : defineRepoExtension(extension);
  return ownerConfig({ effectiveConfig: ownerContext(config, { applicationId, packageId, typescriptProject }),
    extension: normalizedExtension, clientRuntime, packageRuntime });
}

/** A private, immutable input snapshot validates declarations once per worker. */
export function createConfigSession({ config, extension = null }: ConfigOptions & { config: object }) {
  const snapshot = structuredClone(config);
  const model = configurationModel(snapshot);
  const normalizedExtension = extension === null ? null : defineRepoExtension(extension);
  return ({ applicationId, packageId, typescriptProject, clientRuntime = true, packageRuntime = null }: OwnerOptions): Linter.Config[] =>
    ownerConfig({ effectiveConfig: ownerContext(snapshot, { applicationId, packageId, typescriptProject }, structuredClone(model)),
      extension: normalizedExtension, clientRuntime, packageRuntime });
}

type OwnerConfig = OwnerOptions & { effectiveConfig: ReturnType<typeof ownerContext>; extension: ReturnType<typeof defineRepoExtension> | null };
function ownerConfig({ effectiveConfig, extension, clientRuntime, packageRuntime }: OwnerConfig) {
  const resolverContext = createResolverContext();
  const { baseConfig, extensionContext } = createBaseEslintConfig({
    effectiveConfig,
    resolverContext,
    clientRuntime: effectiveConfig.pkg ? false : clientRuntime,
    packageRuntime,
  });
  const portableConfig = effectiveConfig.pkg
    ? createPortableEslintConfigs({
        root: effectiveConfig.root,
        pkg: effectiveConfig.pkg,
        ruleControls: effectiveConfig.rules,
        manifest: effectiveConfig.typescript.manifest,
        toolingEntries: effectiveConfig.toolingEntries,
        ignores: [...effectiveConfig.ignores, ...extensionContext.testOnlyFilePatterns,
          ...(packageRuntime ?? []).flatMap((scope) => scope.nonProduction ? scope.files : [])],
      }).map((entry) => ({
        ...entry,
        plugins: { ...entry.plugins, local: localArchitectureRules },
        settings: { ...entry.settings, monoatlas: { ...(entry.settings?.monoatlas ?? {}),
          root: effectiveConfig.root, repositoryRoot: effectiveConfig.root,
          alias: effectiveConfig.alias, resolverContext,
          paths: { ...effectiveConfig.paths, packages: effectiveConfig.paths.packages },
          packageRoot: effectiveConfig.pkg?.root,
          packagePolicy: effectiveConfig.packagePolicy,
          packageContract: effectiveConfig.pkg?.contract,
          declaredPackageInventory: effectiveConfig.declaredPackageInventory,
        } },
      }))
    : [];
  const extensionRuleConfig = createExtensionRuleConfig(extension?.rules ?? {});
  const configBeforeExtension = [...baseConfig, ...portableConfig, ...extensionRuleConfig.config] as Linter.Config[];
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
  return applyRuleControls(extendedConfig as Linter.Config[], ruleControls, registry, extensionContext.repositoryRoot,
    extensionRuleConfig.bindings);
}
