import { describe, expect, it } from "vitest";

import { trackedArchitectureMarkerRule } from "#src/features/rules/domain/registry/project/tracked-architecture-marker.js";

describe("tracked architecture marker rule", () => {
  it("declares a warning scoped by resolved architecture and exact tracked inventory", () => {
    expect(trackedArchitectureMarkerRule).toMatchObject({
      code: "STRUCTURE-014",
      family: "STRUCTURE",
      subject: "directory-layout",
      capability: "repository.structure.reference",
      certainty: "deterministic",
      defaultSeverity: "warning",
      configuration: { inputs: [
        { path: "architecture", role: "resolved-architecture" },
        { path: "repository-selection.trackedPaths", role: "tracked-inventory" },
      ] },
      executors: [{ provider: "monoatlas", integration: "native", rule: "reference-structure",
        file: "src/features/analysis/infrastructure/checks/reference-structure.js" }],
    });
  });
});
