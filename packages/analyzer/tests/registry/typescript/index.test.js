import { describe, expect, it } from "vitest";

import { typescriptMessages } from "@/registry/typescript/index.js";

describe("typescriptMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(typescriptMessages).sort()).toEqual([
      "doubleAssertion",
      "noFloatingPromises",
      "noMisusedPromises",
    ]);
  });
});

