import { describe, expect, it } from "vitest";

import { architectureMessages } from "@/registry/architecture/index.js";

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
      "infrastructureToUi",
      "innerLayerToComposition",
      "internalReExport",
      "passThrough",
      "privateInfrastructure",
      "productionToTests",
      "publicApiExportAlias",
      "publicApiWildcardExport",
      "publicInfrastructureExport",
      "selfPublicEntrypointImport",
      "uiToInfrastructure",
    ]);
  });
});
