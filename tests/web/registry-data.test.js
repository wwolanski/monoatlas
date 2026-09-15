import { describe, expect, it } from "vitest";

import { DIRECTORY_LABELS, getRegistryRows } from "@/web/registry-data.js";
import { testsMessages } from "@/registry/tests/index.js";

describe("registry web data", () => {
  it("labels the tests category explicitly", () => {
    expect(DIRECTORY_LABELS.tests).toBe("Tests");
    expect(getRegistryRows({ tests: testsMessages })).toMatchObject([
      {
        code: "TEST-001",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Cross Module Private Import",
      },
      {
        code: "TEST-002",
        category: "Tests",
        registryCategory: "tests",
        directory: "tests",
        prefix: "TEST",
        displayName: "Test Only Public Export",
      },
    ]);
  });
});
