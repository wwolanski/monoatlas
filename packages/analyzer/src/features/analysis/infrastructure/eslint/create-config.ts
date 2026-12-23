import type { ConfigOptions, OwnerOptions } from "#src/features/analysis/application/ports/out/types/provider-contracts-port.js";
import { createBaseEslintConfig } from "#src/features/analysis/infrastructure/eslint/base-eslint-config.js";
import { applyRuleControls } from "#src/features/analysis/infrastructure/eslint/eslint-rule-controls.js";
import { createExtensionPlugin } from "#src/features/analysis/infrastructure/eslint/extension-config.js";
import { localArchitectureRules } from "#src/features/analysis/infrastructure/eslint/local-architecture-plugin.js";
import { createPortableEslintConfigs } from "#src/features/analysis/infrastructure/eslint/portable-eslint-config.js";
import {
  hostPreferenceRule, presentationSignalRule, styleBehaviorSelectorRule,
} from "#src/features/analysis/infrastructure/eslint/rules/architecture/ui-presentation-policy.js";
import { type RepositoryModel, type RepositoryModelConfig, type PackageTestingOptions } from "#src/features/architecture/index.js";
import {
  architectureDecisionCatalog, resolvePackageTesting, resolveRepositoryModel, resolveTestingSystem,
  validateArchitectureCatalog,
} from "#src/features/architecture/index.js";
import { deriveApplicationTestingRoots, normalizePackagePolicy, type PackagePolicy, type TestingPolicy } from "#src/features/configuration/index.js";
import { createResolverContext } from "#src/features/repository/resolver.js";
import type { SemanticPortTypes } from "#src/features/repository/typescript.js";
import { normalizeRuleControls } from "#src/features/rules/controls.js";
import { lintMessageRegistry } from "#src/features/rules/index.js";
import { defineRepoExtension, mergeRuleRegistries, validateRuleConfiguration } from "#src/features/rules/validation.js";

import type { Linter } from "eslint";

validateArchitectureCatalog(architectureDecisionCatalog, {
  ruleIds: Object.values(lintMessageRegistry).flatMap((category) => Object.values(category).map((rule) => rule.code)),
});
type ConfigMetadata = { root?: string; model?: RepositoryModel; applications?: RepositoryModelConfig["applications"] };
type Tooling = RepositoryModel["tooling"] & {
  paths: Record<string, string | null> & { source: string };
  alias: string;
  testing: TestingPolicy & { supportPatterns: string[]; packages?: PackageTestingOptions[] };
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

export function ownerContext(config: ConfigMetadata, { applicationId, packageId, typescriptProject }: OwnerOptions, model = configurationModel(config)): ReturnType<typeof projectOwnerContext> {
  const applications = model.applications;
  const packages = model.packages;
  const selectable = [...applications.map((entry) => ({ kind: "application", id: entry.id })),
    ...packages.map((entry) => ({ kind: "package", id: entry.id }))];

  if (applicationId !== undefined && packageId !== undefined) {
    throw new TypeError("Select one ESLint owner by applicationId or packageId, not both.");
  }
  let app = null;
  let pkg = null;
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
  return projectOwnerContext(config, model, app, pkg, typescriptProject);
}

function projectOwnerContext(
  config: ConfigMetadata, model: RepositoryModel,
  app: RepositoryModel["applications"][number] | null | undefined,
  pkg: RepositoryModel["packages"][number] | null | undefined,
  typescriptProject: OwnerOptions["typescriptProject"],
) {
  const tooling = model.tooling as Tooling;
  const packages = model.packages;
  let packageTestPlans = null;

  const repositoryRoot = config?.root ?? process.cwd();
  const paths = { ...asRecord(tooling.paths) };
  let architecture = null;
  const rules = scopedRuleControls(tooling, app);
  let packagePolicy: PackagePolicy = normalizePackagePolicy(undefined, paths.packages ?? null);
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
    workspacePackages: packages.map(({ name, root }) => ({ name, root })),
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

/** A private, immutable input snapshot validates declarations once per worker. */
export function createConfigSession({ config, extension = null, semanticPortTypes, uiPolicyApplications = [] }: ConfigOptions & { config: object; semanticPortTypes?: SemanticPortTypes; uiPolicyApplications?: UiPolicyApplications }) {
  const snapshot = structuredClone(config);
  const model = configurationModel(snapshot);
  const normalizedExtension = extension === null ? null : defineRepoExtension(extension);
  return ({ applicationId, packageId, typescriptProject, clientRuntime = true, packageRuntime = null }: OwnerOptions): Linter.Config[] =>
    ownerConfig({ effectiveConfig: ownerContext(snapshot, { applicationId, packageId, typescriptProject }, structuredClone(model)),
      extension: normalizedExtension, clientRuntime, packageRuntime, semanticPortTypes,
      uiPolicyApplications, applicationId, packageId });
}

type UiPolicyApplications = {
  ruleId: string;
  target: { owner: string; paths: readonly string[]; excludedPaths?: readonly string[] };
  parameters: unknown;
  controls: { enabled: boolean; severity: string | null; exceptions?: readonly string[] };
}[];
type OwnerConfig = OwnerOptions & { semanticPortTypes?: SemanticPortTypes; effectiveConfig: ReturnType<typeof ownerContext>; extension: ReturnType<typeof defineRepoExtension> | null; uiPolicyApplications?: UiPolicyApplications };
const presentationRules = {
  "behavioral-selectors": styleBehaviorSelectorRule,
  "raw-signals": presentationSignalRule,
  "host-preference-keys": hostPreferenceRule,
} as const;
const presentationPlugin = { meta: { name: "monoatlas-presentation" }, rules: presentationRules } as never;
const presentationRuleById = {
  "STYLE-009": "monoatlas-presentation/behavioral-selectors",
  "BOUNDARY-074": "monoatlas-presentation/raw-signals",
  "BOUNDARY-075": "monoatlas-presentation/host-preference-keys",
} as const;

function ownerMatches(target: string, applicationId?: string, packageId?: string): boolean {
  if (applicationId) return target === `application:${applicationId}` || target.startsWith(`business-unit:${applicationId}:`);
  if (packageId) return target === `package:${packageId}` || target.startsWith(`package:${packageId}:`);
  return false;
}

function policyFilePatterns(paths: readonly string[]): string[] {
  return paths.flatMap((entry) => {
    const normalized = entry.replaceAll("\\", "/").replace(/\/$/u, "");
    return normalized === "." ? ["**/*"] : [normalized, `${normalized}/**/*`];
  });
}

function uiPolicyLintConfigs(applications: UiPolicyApplications = [], applicationId?: string, packageId?: string, ignored: readonly string[] = []): Linter.Config[] {
  const selected = applications.filter(({ target }) => ownerMatches(target.owner, applicationId, packageId));
  const configs = selected.flatMap(({ ruleId, parameters, target, controls }) => {
    const rule = ruleId === "TYPESCRIPT-008"
      ? "@typescript-eslint/switch-exhaustiveness-check"
      : presentationRuleById[ruleId as keyof typeof presentationRuleById];
    if (!rule || !target.paths.length) return [];
    const files = ruleId === "TYPESCRIPT-008" ? typedPolicyFilePatterns(target.paths) : target.paths.flatMap((entry) => {
      const normalized = entry.replaceAll("\\", "/").replace(/\/$/u, "");
      return normalized === "." ? ["**/*"] : [normalized, `${normalized}/**/*`];
    });
    const options = ruleId === "TYPESCRIPT-008" ? [{
      allowDefaultCaseForExhaustiveSwitch: true,
      considerDefaultExhaustiveForUnions: false,
      requireDefaultForNonUnion: false,
    }] : [parameters];
    const severity = controls.enabled
      ? controls.severity === "warning" || controls.severity === "info" ? "warn" : "error"
      : "off";
    const ignores = [...ignored, ...(target.excludedPaths ?? [])].flatMap((entry) => {
      const normalized = entry.replaceAll("\\", "/").replace(/\/$/u, "");
      return normalized === "." ? ["**/*"] : [normalized, `${normalized}/**/*`];
    }).concat(ruleId === "TYPESCRIPT-008" ? ["**/*.d.ts"] : []);
    return [{ files, ...(ignores.length ? { ignores } : {}),
      rules: { [rule]: [severity, ...options] as Linter.RuleEntry } }];
  });
  return selected.some(({ ruleId }) => ruleId !== "TYPESCRIPT-008")
    ? [{ plugins: { "monoatlas-presentation": presentationPlugin } }, ...configs]
    : configs;
}

function typedPolicyFilePatterns(paths: readonly string[]): string[] {
  return paths.flatMap((entry) => {
    const normalized = entry.replaceAll("\\", "/").replace(/\/$/u, "");
    if (/\.(?:[cm]?ts|tsx)$/u.test(normalized)) return [normalized];
    return normalized === "." ? ["**/*.{cts,mts,ts,tsx}"] : [`${normalized}/**/*.{cts,mts,ts,tsx}`];
  });
}

function uiPolicyControlConfigs(applications: UiPolicyApplications = [], applicationId?: string, packageId?: string, ignored: readonly string[] = []): Linter.Config[] {
  return applications.filter(({ target }) => ownerMatches(target.owner, applicationId, packageId)).flatMap(({ ruleId, parameters, target, controls }) => {
    const rule = ruleId === "TYPESCRIPT-008"
      ? "@typescript-eslint/switch-exhaustiveness-check"
      : presentationRuleById[ruleId as keyof typeof presentationRuleById];
    if (!rule || !target.paths.length) return [];
    const files = ruleId === "TYPESCRIPT-008" ? typedPolicyFilePatterns(target.paths) : policyFilePatterns(target.paths);
    const options: unknown[] = [ruleId === "TYPESCRIPT-008" ? {
      allowDefaultCaseForExhaustiveSwitch: true,
      considerDefaultExhaustiveForUnions: false,
      requireDefaultForNonUnion: false,
    } : parameters];
    const severity = controls.enabled
      ? controls.severity === "warning" || controls.severity === "info" ? "warn" : "error"
      : "off";
    const ignores = [...ignored, ...(target.excludedPaths ?? [])].flatMap((entry) => {
      const normalized = entry.replaceAll("\\", "/").replace(/\/$/u, "");
      return normalized === "." ? ["**/*"] : [normalized, `${normalized}/**/*`];
    }).concat(ruleId === "TYPESCRIPT-008" ? ["**/*.d.ts"] : []);
    const scoped = [{ files, ...(ignores.length ? { ignores } : {}), rules: { [rule]: [severity, ...options] as Linter.RuleEntry } }];
    const exceptions = controls.enabled ? (controls.exceptions ?? []).map((exception) => ({
      files: [exception], rules: { [rule]: "off" as const },
    })) : [];
    return [...scoped, ...exceptions];
  });
}

export function ownerConfig({ effectiveConfig, extension, clientRuntime, packageRuntime, semanticPortTypes,
  uiPolicyApplications = [], applicationId, packageId }: OwnerConfig): Linter.Config[] {
  const resolverContext = createResolverContext();
  resolverContext.cache("semantic-port-types", () => semanticPortTypes);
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
        respectGitignore: effectiveConfig.respectGitignore,
        ignores: [...effectiveConfig.ignores, ...extensionContext.testOnlyFilePatterns,
          ...(packageRuntime ?? []).flatMap((scope) => scope.nonProduction ? scope.files : [])],
      }).map((entry) => ({
        ...entry,
        plugins: { ...entry.plugins, local: localArchitectureRules },
        settings: { ...entry.settings, monoatlas: { ...(entry.settings?.monoatlas ?? {}),
          root: effectiveConfig.root, repositoryRoot: effectiveConfig.root,
          respectGitignore: effectiveConfig.respectGitignore,
          alias: effectiveConfig.alias, resolverContext,
          paths: { ...effectiveConfig.paths, packages: effectiveConfig.paths.packages },
          packageRoot: effectiveConfig.pkg?.root,
          packagePolicy: effectiveConfig.packagePolicy,
          packageContract: effectiveConfig.pkg?.contract,
          declaredPackageInventory: effectiveConfig.declaredPackageInventory,
        } },
      }))
    : [];
  const extensionRuleConfig = createExtensionPlugin(extension?.rules ?? {});
  const configBeforeExtension = [...baseConfig, ...portableConfig,
    ...uiPolicyLintConfigs(uiPolicyApplications,
      applicationId ?? (effectiveConfig.owner?.kind === "application" || effectiveConfig.owner?.kind === "business-unit"
        ? effectiveConfig.owner.applicationId : undefined),
      packageId ?? (effectiveConfig.owner?.kind === "package" ? effectiveConfig.owner.packageId : undefined),
      [...effectiveConfig.ignores, ...extensionContext.testOnlyFilePatterns,
        ...(packageRuntime ?? []).flatMap((scope) => scope.nonProduction ? scope.files : [])]),
    ...extensionRuleConfig.config] as Linter.Config[];
  const registry = mergeRuleRegistries(lintMessageRegistry, extension?.registry ?? {});
  validateRuleConfiguration(registry, effectiveConfig.rules ?? {});
  const ruleControls = normalizeRuleControls(effectiveConfig.rules ?? {});

  const resolvedApplicationId = applicationId ?? (effectiveConfig.owner?.kind === "application" || effectiveConfig.owner?.kind === "business-unit"
    ? effectiveConfig.owner.applicationId : undefined);
  const resolvedPackageId = packageId ?? (effectiveConfig.owner?.kind === "package" ? effectiveConfig.owner.packageId : undefined);
  const finalize = (config: Linter.Config[]) => [
    ...applyRuleControls(config, ruleControls, registry, extensionContext.repositoryRoot, extensionRuleConfig.bindings),
    ...uiPolicyControlConfigs(uiPolicyApplications, resolvedApplicationId, resolvedPackageId,
      [...effectiveConfig.ignores, ...extensionContext.testOnlyFilePatterns,
        ...(packageRuntime ?? []).flatMap((scope) => scope.nonProduction ? scope.files : [])]),
  ];
  if (extension?.extendConfig === undefined) return finalize(configBeforeExtension);

  const extendedConfig = extension.extendConfig({
    config: configBeforeExtension,
    context: { ...extensionContext, ruleControls },
    registry: { ...registry, architectureMessages: registry.architecture,
      lintMessageRegistry: registry, typescriptMessages: registry.typescript },
  });
  if (!Array.isArray(extendedConfig)) throw new TypeError("monoatlas extension.extendConfig must return an ESLint config array");
  return finalize(extendedConfig as Linter.Config[]);
}
