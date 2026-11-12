import { describe, expect, it } from "vitest";

import { lintMessageRegistry } from "@/domain/rules/registry/message-registry.js";

describe("message registry data entrypoint", () => {
  it("exposes the browser-safe registry categories", () => {
    expect(Object.keys(lintMessageRegistry).sort()).toEqual([
      "architecture",
      "project",
      "quality",
      "query",
      "react",
      "relativeImports",
      "tests",
      "types",
      "typescript",
      "vitest",
      "xstate",
      "zustand",
    ]);
  });
});
