import { describe, expect, it } from "vitest";

import { relativeImportMessages } from "#src/domain/rules/registry/relative-imports/index.js";

describe("relativeImportMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(relativeImportMessages).sort()).toEqual([
      "missingExtension",
      "noRelativeInternalImports",
    ]);
  });
});
