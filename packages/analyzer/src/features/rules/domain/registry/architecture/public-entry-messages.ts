import { applicationToUi } from "#src/features/rules/domain/registry/architecture/application-to-ui.js";
import { compositionApplicationBypass } from "#src/features/rules/domain/registry/architecture/composition-application-bypass.js";
import { crossModuleDeepImport } from "#src/features/rules/domain/registry/architecture/cross-module-deep-import.js";
import { configured, configuredWithInputs, distributionEntry, moduleEntryInputs } from "#src/features/rules/domain/registry/architecture/definition-inputs.js";
import { domainToInfrastructureFramework } from "#src/features/rules/domain/registry/architecture/domain-to-infrastructure-framework.js";
import { domainToUiFramework } from "#src/features/rules/domain/registry/architecture/domain-to-ui-framework.js";
import { indirectReExport } from "#src/features/rules/domain/registry/architecture/indirect-re-export.js";
import { infrastructureToUi } from "#src/features/rules/domain/registry/architecture/infrastructure-to-ui.js";
import { internalImportAlias } from "#src/features/rules/domain/registry/architecture/internal-import-alias.js";
import { internalNamespaceImport } from "#src/features/rules/domain/registry/architecture/internal-namespace-import.js";
import { internalReExport } from "#src/features/rules/domain/registry/architecture/internal-re-export.js";
import { passThrough } from "#src/features/rules/domain/registry/architecture/pass-through.js";
import { privateInfrastructure } from "#src/features/rules/domain/registry/architecture/private-infrastructure.js";
import { productionToTestsMessage } from "#src/features/rules/domain/registry/architecture/production-to-tests-message.js";
import { publicApiExportAlias } from "#src/features/rules/domain/registry/architecture/public-api-export-alias.js";
import { publicApiWildcardExport } from "#src/features/rules/domain/registry/architecture/public-api-wildcard-export.js";
import { publicInfrastructureExport } from "#src/features/rules/domain/registry/architecture/public-infrastructure-export.js";
import { uiToInfrastructure } from "#src/features/rules/domain/registry/architecture/ui-to-infrastructure.js";
import { withProjectionLimitation } from "#src/features/rules/domain/registry/architecture-metadata.js";

export const publicEntryMessages = {
  applicationToUi: configured(applicationToUi),
  uiToInfrastructure: configured(uiToInfrastructure),
  crossModuleDeepImport: configured(crossModuleDeepImport),
  publicInfrastructureExport: configuredWithInputs(publicInfrastructureExport, moduleEntryInputs),
  compositionApplicationBypass,
  privateInfrastructure: configured(privateInfrastructure),
  infrastructureToUi: configured(infrastructureToUi),
  productionToTests: productionToTestsMessage,
  domainToUiFramework: configured(domainToUiFramework),
  domainToInfrastructureFramework: configured(domainToInfrastructureFramework),
  passThrough: configuredWithInputs(passThrough, moduleEntryInputs),
  publicApiWildcardExport: configuredWithInputs(publicApiWildcardExport, [...moduleEntryInputs, distributionEntry,
    { path: "packages.<id>.architecture.decisions.facade.explicitExports", role: "requirement-activation", description: "Require an explicit export list on distribution facades. Feature module entries keep their independent requirement." },
  ]),
  publicApiExportAlias: configuredWithInputs(publicApiExportAlias, [...moduleEntryInputs, distributionEntry,
    { path: "packages.<id>.architecture.decisions.facade.stableNames", role: "requirement-activation", description: "Require original export names on distribution facades. Set false for an SDK that publishes different external names." },
  ]),
  internalReExport: configuredWithInputs(internalReExport, [...moduleEntryInputs, distributionEntry]),
  internalNamespaceImport: withProjectionLimitation(configured(internalNamespaceImport),
    "This fixed import-shape requirement is evaluated from workspace-owned imports and is not projected from architecture choices."),
  internalImportAlias: withProjectionLimitation(configured(internalImportAlias),
    "This fixed import-name requirement is evaluated from workspace-owned imports and is not projected from architecture choices."),
  indirectReExport: withProjectionLimitation(configuredWithInputs(indirectReExport, [...moduleEntryInputs, distributionEntry]),
    "This fixed forwarding requirement is evaluated against non-public source files and designated entrypoints, not projected from architecture choices."),
};
