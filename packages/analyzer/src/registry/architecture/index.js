import { stateEngine } from "#src/registry/architecture/state-engine.js";
import { stateSelectors } from "#src/registry/architecture/state-selectors.js";
import { stateAccess } from "#src/registry/architecture/state-access.js";
import { uiHookPlacement } from "#src/registry/architecture/ui-hook-placement.js";
import { uiLocalState } from "#src/registry/architecture/ui-local-state.js";
import { uiModelPurity } from "#src/registry/architecture/ui-model-purity.js";
import { applicationToInfrastructure } from "#src/registry/architecture/application-to-infrastructure.js";
import { applicationToUi } from "#src/registry/architecture/application-to-ui.js";
import { crossModuleDeepImport } from "#src/registry/architecture/cross-module-deep-import.js";
import { domainToApplication } from "#src/registry/architecture/domain-to-application.js";
import { domainToInfrastructure } from "#src/registry/architecture/domain-to-infrastructure.js";
import { domainToInfrastructureFramework } from "#src/registry/architecture/domain-to-infrastructure-framework.js";
import { domainToStateFramework } from "#src/registry/architecture/domain-to-state-framework.js";
import { domainToUi } from "#src/registry/architecture/domain-to-ui.js";
import { domainToUiFramework } from "#src/registry/architecture/domain-to-ui-framework.js";
import { infrastructureToUi } from "#src/registry/architecture/infrastructure-to-ui.js";
import { innerLayerToComposition } from "#src/registry/architecture/inner-layer-to-composition.js";
import { internalReExport } from "#src/registry/architecture/internal-re-export.js";
import { privatePackageImport } from "#src/registry/architecture/private-package-import.js";
import { forbiddenPackageDependency } from "#src/registry/architecture/forbidden-package-dependency.js";
import { packageLayerDependency } from "#src/registry/architecture/package-layer-dependency.js";
import { passThrough } from "#src/registry/architecture/pass-through.js";
import { privateInfrastructure } from "#src/registry/architecture/private-infrastructure.js";
import { productionToTests } from "#src/registry/architecture/production-to-tests.js";
import { profileDependency } from "#src/registry/architecture/profile-dependency.js";
import { publicApiExportAlias } from "#src/registry/architecture/public-api-export-alias.js";
import { publicApiWildcardExport } from "#src/registry/architecture/public-api-wildcard-export.js";
import { publicInfrastructureExport } from "#src/registry/architecture/public-infrastructure-export.js";
import { selfPublicEntrypointImport } from "#src/registry/architecture/self-public-entrypoint-import.js";
import { sharedToApp } from "#src/registry/architecture/shared-to-app.js";
import { sharedToFeature } from "#src/registry/architecture/shared-to-feature.js";
import { uiToInfrastructure } from "#src/registry/architecture/ui-to-infrastructure.js";
import { libraryImport } from "#src/registry/architecture/library-import.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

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

const configured = (definition) =>
  withConfigurationInputs(definition, architectureInputs);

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
  stateSelectors: configured(stateSelectors),
  stateAccess: configured(stateAccess),
  uiHookPlacement: configured(uiHookPlacement),
  uiLocalState: configured(uiLocalState),
  uiModelPurity: configured(uiModelPurity),

};
