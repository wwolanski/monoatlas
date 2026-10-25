import { describe, expect, it } from "vitest";

import { testsMessages } from "@/domain/rules/registry/tests/index.js";

describe("testsMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(testsMessages).sort()).toEqual([
      "crossModulePrivateImport",
      "exactRunnerCoverageVersion",
      "mirroredTestDirectories",
      "requiredTestFiles",
      "testOnlyPublicExport",
      "testsOutsideSource",
    ]);
  });
});
