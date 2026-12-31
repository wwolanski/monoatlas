import { describe, expect, it } from "vitest";

import { projectMessages } from "#src/features/rules/domain/registry/project/index.js";

describe("projectMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(projectMessages).sort()).toEqual([
      "TOOLING-011",
      "TOOLING-012",
      "TOOLING-013",
      "TOOLING-014",
      "TOOLING-015",
      "circularDependencies",
      "duplicateExports",
      "sourceDirectory",
      "realEntries",
      "requiredNodeKind",
      "featureEntrypoint",
      "closedChildren",
      "representableFeatureName",
      "trackedArchitectureMarker",
      "untouchedSeedTemplate",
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
      "publishedTypesDependency",
      "unusedDependencies",
      "unusedDevDependencies",
      "unusedEnumMembers",
      "unusedExports",
      "unusedFiles",
      "unusedTypes",
    ].sort());
  });

  it("activates the published declaration dependency requirement as a native repository check", () => {
    expect(projectMessages.publishedTypesDependency).toMatchObject({
      code: "DEPS-016", subject: "dependency-edge",
      executors: expect.arrayContaining([expect.objectContaining({ provider: "monoatlas", integration: "native", rule: "workspace-graph" })]),
    });
  });
});
