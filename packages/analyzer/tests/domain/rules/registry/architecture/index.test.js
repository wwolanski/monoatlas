import { describe, expect, it } from "vitest";

import { architectureMessages } from "@/domain/rules/registry/architecture/index.js";

describe("architectureMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(architectureMessages).sort()).toEqual([
      "applicationToInfrastructure",
      "applicationToUi",
      "crossModuleDeepImport",
      "domainToApplication",
      "domainToInfrastructure",
      "domainToInfrastructureFramework",
      "domainToStateFramework",
      "domainToUi",
      "domainToUiFramework",
      "forbiddenPackageDependency",
      "infrastructureToUi",
      "innerLayerToComposition",
      "internalReExport",
      "packageLayerDependency",
      "passThrough",
      "privateInfrastructure",
      "privatePackageImport",
      "productionToTests",
      "profileDependency",
      "publicApiExportAlias",
      "publicApiWildcardExport",
      "publicInfrastructureExport",
      "selfPublicEntrypointImport",
      "sharedToApp",
      "sharedToFeature",
      "stateAccess",
      "stateEngine",
      "selectorRuntimeDependencies",
      "selectorExternalEffects",
      "selectorInputMutation",
      "uiHookPlacement",
      "uiLocalState",
      "uiModelPlacement",
      "uiModelPurity",
      "libraryImport",
      "uiToInfrastructure",
    ].sort());
  });
});
