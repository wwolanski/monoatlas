import { describe, expect, it } from "vitest";

import { typesMessages } from "@/domain/rules/registry/types/index.js";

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

