import { applicationToInfrastructure } from "./application-to-infrastructure.js";
import { applicationToUi } from "./application-to-ui.js";
import { crossModuleDeepImport } from "./cross-module-deep-import.js";
import { domainToApplication } from "./domain-to-application.js";
import { domainToInfrastructure } from "./domain-to-infrastructure.js";
import { domainToInfrastructureFramework } from "./domain-to-infrastructure-framework.js";
import { domainToStateFramework } from "./domain-to-state-framework.js";
import { domainToUi } from "./domain-to-ui.js";
import { domainToUiFramework } from "./domain-to-ui-framework.js";
import { infrastructureToUi } from "./infrastructure-to-ui.js";
import { innerLayerToComposition } from "./inner-layer-to-composition.js";
import { internalReExport } from "./internal-re-export.js";
import { passThrough } from "./pass-through.js";
import { privateInfrastructure } from "./private-infrastructure.js";
import { productionToTests } from "./production-to-tests.js";
import { publicApiExportAlias } from "./public-api-export-alias.js";
import { publicApiWildcardExport } from "./public-api-wildcard-export.js";
import { publicInfrastructureExport } from "./public-infrastructure-export.js";
import { uiToInfrastructure } from "./ui-to-infrastructure.js";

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
