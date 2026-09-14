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
import { uiToInfrastructure } from "#src/registry/architecture/ui-to-infrastructure.js";

export const architectureMessages = {
  domainToApplication,
  domainToInfrastructure,
  domainToUi,
  applicationToInfrastructure,
  applicationToUi,
  uiToInfrastructure,
  crossModuleDeepImport,
  publicInfrastructureExport,
  privateInfrastructure,
  infrastructureToUi,
  productionToTests,
  domainToUiFramework,
  domainToInfrastructureFramework,
  passThrough,
  publicApiWildcardExport,
  publicApiExportAlias,
  internalReExport,
  innerLayerToComposition,
  domainToStateFramework,
};
