import { describe, expect, it } from "vitest";

import { packageBoundaryMessages } from "#src/features/rules/domain/registry/architecture/package-boundary-messages.js";

describe("package boundary messages", () => {
  it("keeps package import and allowlist checks tied to package ownership and resolved edges", () => {
    expect(packageBoundaryMessages.privatePackageImport).toMatchObject({ code: "BOUNDARY-017" });
    expect(packageBoundaryMessages.forbiddenPackageDependency).toMatchObject({ code: "BOUNDARY-018" });
    for (const key of ["privatePackageImport", "forbiddenPackageDependency"] as const) {
      expect(packageBoundaryMessages[key].configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
        "paths.packages", "packages.<id>.architecture.extensions.package-policy", "workspaceGraph.nodes[].owner", "workspaceGraph.edges[]",
      ]));
    }
  });

  it("declares evidence for browser and published package entry boundaries", () => {
    expect(packageBoundaryMessages.browserPackageBoundary.configuration.inputs.map(({ path }) => path)).toEqual(expect.arrayContaining([
      "repositoryModel.packages[].contract.entries", "externalPackages.<name>.entries.<subpath>", "workspaceGraph.edges[]",
    ]));
    expect(packageBoundaryMessages.publicContractTypeBoundary.configuration.inputs.map(({ path }) => path)).toContain("package.json#exports");
  });
});
