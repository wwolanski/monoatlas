import { describe, expect, it } from "vitest";

import { qualityMessages } from "#src/domain/rules/registry/quality/index.js";

describe("qualityMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(qualityMessages).sort()).toEqual([
      "fileLines",
      "noControlRegex",
      "suppressionJustification",
    ]);
  });
});

