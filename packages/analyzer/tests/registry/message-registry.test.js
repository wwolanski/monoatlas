import { describe, expect, it } from "vitest";

import { lintMessageRegistry } from "@/registry/message-registry.js";

describe("message registry data entrypoint", () => {
  it("exposes the browser-safe registry categories", () => {
    expect(Object.keys(lintMessageRegistry).sort()).toEqual([
      "architecture",
      "project",
      "quality",
      "query",
      "relativeImports",
      "tests",
      "types",
      "typescript",
    ]);
  });
});
