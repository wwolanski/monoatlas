import { describe, expect, it } from "vitest";

import { sourceDirectory } from "#src/features/rules/domain/registry/project/source-directory.js";

describe("STRUCTURE-001 source directory", () => {
  it("publishes deterministic native-provider metadata", () => {
    expect(sourceDirectory).toMatchObject({
      code: "STRUCTURE-001",
      capability: "repository.structure.source-directory",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "native",
          rule: "source-directory",
        },
      ],
    });
  });
});
