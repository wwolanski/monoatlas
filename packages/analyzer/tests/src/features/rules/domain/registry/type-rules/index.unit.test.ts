import { describe, expect, it } from "vitest";

import { typesMessages } from "#src/features/rules/domain/registry/type-rules/index.js";

describe("typesMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(typesMessages).sort()).toEqual([
      "exportedTypeOutsideTypeFile",
      "genericTypesFileName",
      "missingTypeExport",
      "runtimeConstruct",
      "singleConsumerType",
      "unnecessaryTypeExport",
    ]);
  });
});

