import { stateEngine } from "#src/domain/rules/registry/architecture/state-engine.js";
import { selectorRuntimeDependencies, selectorExternalEffects, selectorInputMutation } from "#src/domain/rules/registry/architecture/state-selectors.js";
import { stateAccess } from "#src/domain/rules/registry/architecture/state-access.js";
import { uiHookPlacement } from "#src/domain/rules/registry/architecture/ui-hook-placement.js";
import { uiLocalState } from "#src/domain/rules/registry/architecture/ui-local-state.js";
import { uiModelPlacement } from "#src/domain/rules/registry/architecture/ui-model-placement.js";
import { uiModelPurity } from "#src/domain/rules/registry/architecture/ui-model-purity.js";
import { applicationToInfrastructure } from "#src/domain/rules/registry/architecture/application-to-infrastructure.js";
import { applicationToUi } from "#src/domain/rules/registry/architecture/application-to-ui.js";
import { crossModuleDeepImport } from "#src/domain/rules/registry/architecture/cross-module-deep-import.js";
import { domainToApplication } from "#src/domain/rules/registry/architecture/domain-to-application.js";
import { domainToInfrastructure } from "#src/domain/rules/registry/architecture/domain-to-infrastructure.js";
import { domainToInfrastructureFramework } from "#src/domain/rules/registry/architecture/domain-to-infrastructure-framework.js";
import { domainToStateFramework } from "#src/domain/rules/registry/architecture/domain-to-state-framework.js";
import { domainToUi } from "#src/domain/rules/registry/architecture/domain-to-ui.js";
import { domainToUiFramework } from "#src/domain/rules/registry/architecture/domain-to-ui-framework.js";
import { infrastructureToUi } from "#src/domain/rules/registry/architecture/infrastructure-to-ui.js";
import { innerLayerToComposition } from "#src/domain/rules/registry/architecture/inner-layer-to-composition.js";
import { internalReExport } from "#src/domain/rules/registry/architecture/internal-re-export.js";
import { privatePackageImport } from "#src/domain/rules/registry/architecture/private-package-import.js";
import { forbiddenPackageDependency } from "#src/domain/rules/registry/architecture/forbidden-package-dependency.js";
import { packageLayerDependency } from "#src/domain/rules/registry/architecture/package-layer-dependency.js";
import { passThrough } from "#src/domain/rules/registry/architecture/pass-through.js";
import { privateInfrastructure } from "#src/domain/rules/registry/architecture/private-infrastructure.js";
import { productionToTests } from "#src/domain/rules/registry/architecture/production-to-tests.js";
import { profileDependency } from "#src/domain/rules/registry/architecture/profile-dependency.js";
import { publicApiExportAlias } from "#src/domain/rules/registry/architecture/public-api-export-alias.js";
import { publicApiWildcardExport } from "#src/domain/rules/registry/architecture/public-api-wildcard-export.js";
import { publicInfrastructureExport } from "#src/domain/rules/registry/architecture/public-infrastructure-export.js";
import { selfPublicEntrypointImport } from "#src/domain/rules/registry/architecture/self-public-entrypoint-import.js";
import { sharedToApp } from "#src/domain/rules/registry/architecture/shared-to-app.js";
import { sharedToFeature } from "#src/domain/rules/registry/architecture/shared-to-feature.js";
import { uiToInfrastructure } from "#src/domain/rules/registry/architecture/ui-to-infrastructure.js";
import { libraryImport } from "#src/domain/rules/registry/architecture/library-import.js";
import { withConfigurationInputs } from "#src/domain/rules/registry/define-message.js";
import { withProjectionLimitation } from "#src/domain/rules/registry/architecture-metadata.js";

const architectureInputs = [
  {
    path: "architecture",
    role: "architecture-profile",
    description: "Optional versioned feature-layered contract; layers maps architectural roles to directory names.",
  },
  {
    path: "paths.source",
    role: "scope",
    description: "Production source root analyzed by architecture rules.",
  },
  {
    path: "paths.features",
    role: "layout",
    description: "Feature-module root and public API entrypoint scope.",
  },
  {
    path: "paths.packages",
    role: "scope",
    description: "Optional package source scope.",
  },
  {
    path: "paths.tests",
    role: "classification",
    description: "Optional dedicated test-only scope.",
  },
  {
    path: "alias",
    role: "resolution",
    description: "Canonical internal import alias used in dependency patterns.",
  },
];

const configuredWithInputs = (definition, inputs = []) => {
  const byPath = new Map([...architectureInputs, ...(definition.configuration?.inputs ?? []), ...inputs]
    .map((input) => [input.path, input]));
  return withConfigurationInputs(definition, [...byPath.values()]);
};
const configured = (definition) => configuredWithInputs(definition);

const packageInputs = [
  {
    path: "paths.packages",
    role: "scope",
    description: "Root directory containing package workspaces; null disables package-specific checks.",
  },
  {
    path: "packagePolicy.enabled",
    role: "policy-toggle",
    description: "Enables package-specific architecture checks for the repository.",
  },
  {
    path: "packagePolicy.packages.<path>.enabled",
    role: "package-toggle",
    description: "Enables package-specific checks for an individual workspace package.",
  },
];

export const architectureMessages = {
  profileDependency,
  domainToApplication: configured(domainToApplication),
  domainToInfrastructure: configured(domainToInfrastructure),
  domainToUi: configured(domainToUi),
  applicationToInfrastructure: configured(applicationToInfrastructure),
  applicationToUi: configured(applicationToUi),
  uiToInfrastructure: configured(uiToInfrastructure),
  crossModuleDeepImport: configured(crossModuleDeepImport),
  publicInfrastructureExport: configured(publicInfrastructureExport),
  privateInfrastructure: configured(privateInfrastructure),
  infrastructureToUi: configured(infrastructureToUi),
  productionToTests: configured(productionToTests),
  domainToUiFramework: configured(domainToUiFramework),
  domainToInfrastructureFramework: configured(domainToInfrastructureFramework),
  passThrough: configured(passThrough),
  publicApiWildcardExport: configured(publicApiWildcardExport),
  publicApiExportAlias: configured(publicApiExportAlias),
  internalReExport: withConfigurationInputs(internalReExport, [
    ...architectureInputs,
    {
      path: "packagePolicy.packages.<path>.sourceEntrypoints",
      role: "public-api",
      description: "Additional source entrypoints when package exports cannot be mapped from build output through rootDir and outDir.",
    },
  ]),
  privatePackageImport: withConfigurationInputs(privatePackageImport, [
    ...packageInputs,
    {
      path: "packagePolicy.packages.<path>.enforcePublicImports",
      role: "package-policy",
      description: "Requires consumers of this package to import only declared package exports; defaults to true.",
    },
    {
      path: "package.json#exports",
      role: "public-api",
      description: "Declared public import specifiers, including exported subpaths.",
    },
  ]),
  forbiddenPackageDependency: withConfigurationInputs(forbiddenPackageDependency, [
    ...packageInputs,
    {
      path: "packagePolicy.packages.<path>.allowedDependencies",
      role: "package-policy",
      description: "Optional allowlist of workspace package names; omitted means unrestricted, [] allows none.",
    },
  ]),
  packageLayerDependency: withConfigurationInputs(packageLayerDependency, [
    ...packageInputs,
    {
      path: "packagePolicy.defaultLayout",
      role: "default-layout",
      description: "Default package layout: flat (no layer checks), layered, or auto; defaults to flat.",
    },
    {
      path: "packagePolicy.packages.<path>.layout",
      role: "package-layout",
      description: "Overrides the layout for one package. Layer checks run only for layered or detected auto layouts.",
    },
    {
      path: "packagePolicy.packages.<path>.layers",
      role: "layer-paths",
      description: "Optional package-relative domain, application, infrastructure, UI, and composition directories.",
    },
  ]),
  innerLayerToComposition: configured(innerLayerToComposition),
  domainToStateFramework: configured(domainToStateFramework),
  selfPublicEntrypointImport: configured(selfPublicEntrypointImport),
  sharedToFeature: configured(sharedToFeature),
  sharedToApp: configured(sharedToApp),
  libraryImport: configured(libraryImport),
  stateEngine: configured(stateEngine),
  selectorRuntimeDependencies: configured(selectorRuntimeDependencies),
  selectorExternalEffects: configured(selectorExternalEffects),
  selectorInputMutation: configured(selectorInputMutation),
  stateAccess: configured(stateAccess),
  uiHookPlacement: configuredWithInputs(uiHookPlacement, [
    { path: "architecture.features.<feature>.decisions.ui-hooks", role: "hook-placement", description: "Declares the fixed feature ui/hooks boundary, independently of state binding choices." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "The resolved UI role identifies component, hook, or model locations independently of folder spelling." },
  ]),
  uiLocalState: configuredWithInputs(uiLocalState, [
    { path: "architecture.features.<feature>.decisions.ui-local-state", role: "local-state-policy", description: "Selects the function roles permitted to own React local state in the feature." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "The resolved UI role distinguishes component, hook, and model functions from their paths." },
    { path: "recognized React imports and runtime facts", role: "checker-facts", description: "The checker evaluates recognized React state APIs and runtime binding facts; unknown wrappers remain unresolved." },
  ]),
  uiModelPlacement: configured(uiModelPlacement),
  uiModelPurity: configuredWithInputs(uiModelPurity, [
    { path: "architecture.features.<feature>.decisions.ui-model", role: "model-layout", description: "Selects whether presentation models are colocated with components or grouped in ui/model." },
    { path: "resolved node.uiRole", role: "resolved-role", description: "The resolved model, mapper or formatter role follows directory and file naming conventions independently of starters." },
    { path: "recognized React and state imports", role: "checker-facts", description: "The checker evaluates recognized runtime dependencies; unrecognized wrappers and broader semantic purity require review." },
  ]),

};

for (const [name, definition] of Object.entries(architectureMessages)) {
  if (/^ARCH-00[1-9]$|^ARCH-0(1\d|2[0-7])$/.test(definition.code)) {
    architectureMessages[name] = withProjectionLimitation(definition,
      definition.code === "ARCH-027"
        ? "This checker validates recognized integration imports against the selected library contract. The shared policy projection has no evaluator for integration specifiers or package activation, so the rule remains explicitly unmapped."
        : "This checker evaluates import or export relationships using resolved roles, owners, and paths. The shared policy projection does not yet render import-edge constraints, so this rule remains explicitly unmapped; its existing import analysis is unchanged.",
      definition.code === "ARCH-027" ? [
        { path: "architecture.features.<feature>.decisions.server-cache-library", role: "integration-selection", description: "Selects the supported library integration whose import contract is checked for this feature." },
        { path: "architecture.features.<feature>.decisions.state-engine", role: "integration-selection", description: "Selects the feature state engine whose import contract may be enabled." },
        { path: "architecture.features.<feature>.decisions.ui-state-engine", role: "integration-selection", description: "Selects the UI state engine whose import contract may be enabled." },
        { path: "architecture.decisions.global-state-engine", role: "integration-selection", description: "Selects the repository global state engine whose import contract may be enabled." },
        { path: "architecture.features.<feature>.decisions.workflow-engine", role: "integration-selection", description: "Selects the workflow integration whose import contract may be enabled for this feature." },
        { path: "package.json#dependencies", role: "integration-package", description: "Declares the integration package resolved by the import checker." },
      ] : []);
  }
}
