import { describe, expect, it } from "vitest";

import { referenceStructureRules } from "#src/features/rules/domain/registry/project/reference-structure.js";

describe("atomic reference structure rules", () => {
  it.each([
    ["realEntries", "STRUCTURE-003", "STRUCTURE", "file-presence"],
    ["requiredNodeKind", "STRUCTURE-004", "STRUCTURE", "directory-layout"],
    ["featureEntrypoint", "STRUCTURE-005", "STRUCTURE", "file-presence"],
    ["closedChildren", "STRUCTURE-006", "STRUCTURE", "directory-layout"],
    ["representableFeatureName", "STRUCTURE-007", "STRUCTURE", "directory-layout"],
    ["executableOutsideAssets", "PLACEMENT-003", "PLACEMENT", "responsibility-location"],
  ] as const)("declares %s with a fixed subject and native adapter", (name, code, family, subject) => {
    const expectedExecutors = [
      { provider: "monoatlas", integration: "native", rule: "reference-structure", file: "src/features/analysis/infrastructure/adapters/out/checks/reference-structure.js" },
      ...(code === "STRUCTURE-003" ? [{ provider: "monoatlas", integration: "native", rule: "repository-symlink", file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js" }] : []),
    ];
    expect(referenceStructureRules[name]).toMatchObject({
      code, family, subject, capability: code === "PLACEMENT-003" ? "repository.placement.assets" : "repository.structure.reference",
      certainty: "deterministic", defaultSeverity: "error",
      executors: expectedExecutors,
    });
  });

  it("routes symbolic-link findings from both source and test scanners through the same native requirement", () => {
    expect(referenceStructureRules.realEntries.executors).toContainEqual({
      provider: "monoatlas", integration: "native", rule: "repository-symlink",
      file: "src/features/analysis/infrastructure/adapters/out/checks/client-testing.js",
    });
  });
});
