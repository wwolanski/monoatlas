import { describe, expect, it } from "vitest";

import { libraryDependencies } from "@/domain/rules/registry/project/library-dependencies.js";

describe("DEPS-006 TanStack Query dependencies", () => {
  it("publishes deterministic native-provider metadata", () => {
    expect(libraryDependencies).toMatchObject({
      code: "DEPS-006",
      capability: "project.dependencies.runtime-integration",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "native",
          rule: "library-dependencies",
        },
      ],
    });
  });
});
