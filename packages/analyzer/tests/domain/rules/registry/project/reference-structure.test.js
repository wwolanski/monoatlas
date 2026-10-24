import { describe, expect, it } from "vitest";

import { referenceStructure } from "@/domain/rules/registry/project/reference-structure.js";

describe("STRUCTURE-002 reference structure", () => {
  it("publishes deterministic native-provider metadata and configuration inputs", () => {
    expect(referenceStructure).toMatchObject({
      code: "STRUCTURE-002",
      capability: "repository.structure.reference",
      certainty: "deterministic",
      provider: "repoatlas",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "native",
          rule: "reference-structure",
          file: "src/infrastructure/repository/checks/reference-structure.js",
        },
      ],
      configuration: {
        optionsSchema: { type: "object", additionalProperties: false },
        inputs: expect.arrayContaining([
          { path: "architecture", role: "architecture-profile", description: expect.any(String) },
          { path: "paths.features", role: "feature-root", description: expect.any(String) },
          { path: "rules.ARCH-007.options.entrypoints", role: "public-api", description: expect.any(String) },
        ]),
      },
    });
    expect(referenceStructure.configuration.examples).toEqual([]);
  });
});
