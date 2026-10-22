import { describe, expect, it } from "vitest";

import { testsMessages } from "@/registry/tests/index.js";

describe("testsMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(testsMessages).sort()).toEqual([
      "clientTestLayout",
      "clientTestTooling",
      "crossModulePrivateImport",
      "testOnlyPublicExport",
    ]);
  });
});
