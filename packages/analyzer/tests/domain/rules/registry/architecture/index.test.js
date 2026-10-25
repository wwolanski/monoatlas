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
      "selectorRuntimeDependencies",
      "selectorExternalEffects",
      "selectorInputMutation",
      "uiHookPlacement",
      "uiModelPlacement",
      "uiModelPurity",
      "libraryImport",
      "uiToInfrastructure",
      "BOUNDARY-026", "BOUNDARY-027", "BOUNDARY-028", "BOUNDARY-029", "BOUNDARY-030", "BOUNDARY-032",
      "STATE-001", "STATE-002", "STATE-003", "STATE-004", "STATE-005", "STATE-006", "STATE-007",
      "STATE-008", "STATE-009", "STATE-010", "STATE-011", "STATE-012", "STATE-013",
    ].sort());
  });
});
