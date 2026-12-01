import { describe, expect, it } from "vitest";

import { typescriptMessages } from "#src/domain/rules/registry/typescript/index.js";

describe("typescriptMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(typescriptMessages).sort()).toEqual([
      "conditional",
      "doubleAssertion",
      "noFloatingPromises",
      "predicate",
      "spread",
      "voidReturn",
    ]);
  });
});

