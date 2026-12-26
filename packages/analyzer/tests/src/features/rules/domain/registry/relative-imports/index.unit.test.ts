import { describe, expect, it } from "vitest";

import { relativeImportMessages } from "#src/features/rules/domain/registry/relative-imports/index.js";

describe("relativeImportMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(relativeImportMessages).sort()).toEqual([
      "importTypeSideEffects",
      "missingExtension",
      "noRelativeInternalImports",
    ]);
  });
});
