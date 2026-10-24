import { describe, expect, it } from "vitest";

import { projectMessages } from "@/domain/rules/registry/project/index.js";

describe("projectMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(projectMessages).sort()).toEqual([
      "circularDependencies",
      "duplicateExports",
      "referenceStructure",
      "sourceDirectory",
      "libraryDependencies",
      "reactPlatform",
      "typeCheck",
      "unlistedDependencies",
      "unresolvedImports",
      "unusedDependencies",
      "unusedDevDependencies",
      "unusedEnumMembers",
      "unusedExports",
      "unusedFiles",
      "unusedTypes",
    ].sort());
  });
});
