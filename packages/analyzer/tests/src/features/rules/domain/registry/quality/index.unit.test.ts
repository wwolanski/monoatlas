import { describe, expect, it } from "vitest";

import { qualityMessages } from "#src/features/rules/domain/registry/quality/index.js";

describe("qualityMessages", () => {
  it("exports exactly the category rules", () => {
    expect(Object.keys(qualityMessages).sort()).toEqual([
      "blockDepth",
      "callbackReturn",
      "complexity",
      "dependencies",
      "fetchOptions",
      "fileLines",
      "functionLines",
      "listenerReference",
      "missingThrow",
      "noControlRegex",
      "preserveCause",
      "sharedFill",
      "suppressionJustification",
    ]);
  });
});

