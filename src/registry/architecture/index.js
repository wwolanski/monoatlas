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
import { passThrough } from "#src/registry/architecture/pass-through.js";
import { privateInfrastructure } from "#src/registry/architecture/private-infrastructure.js";
import { productionToTests } from "#src/registry/architecture/production-to-tests.js";
import { publicApiExportAlias } from "#src/registry/architecture/public-api-export-alias.js";
import { publicApiWildcardExport } from "#src/registry/architecture/public-api-wildcard-export.js";
import { publicInfrastructureExport } from "#src/registry/architecture/public-infrastructure-export.js";
import { selfPublicEntrypointImport } from "#src/registry/architecture/self-public-entrypoint-import.js";
import { uiToInfrastructure } from "#src/registry/architecture/ui-to-infrastructure.js";
import { withConfigurationInputs } from "#src/registry/define-message.js";

const architectureInputs = [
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

export const architectureMessages = {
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
  internalReExport: configured(internalReExport),
  innerLayerToComposition: configured(innerLayerToComposition),
  domainToStateFramework: configured(domainToStateFramework),
  selfPublicEntrypointImport: configured(selfPublicEntrypointImport),
};
