import { describe, expect, it } from "vitest";

import { projectMessages } from "@/domain/rules/registry/project/index.js";

describe("projectMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(projectMessages).sort()).toEqual([
      "circularDependencies",
      "duplicateExports",
      "sourceDirectory",
      "realEntries",
      "requiredNodeKind",
      "featureEntrypoint",
      "closedChildren",
      "representableFeatureName",
      "executableOutsideAssets",
      "requiredDeclaration",
      "supportedInstalledVersion",
      "supportedDeclarationRange",
      "installedWithinDeclaredRange",
      "installedPackageResolvable",
      "matchingRuntimeVersions",
      "typeCheck",
      "unlistedDependencies",
      "unresolvedImports",
      "productionDependency",
      "unusedDependencies",
      "unusedDevDependencies",
      "unusedEnumMembers",
      "unusedExports",
      "unusedFiles",
      "unusedTypes",
    ].sort());
  });
});
