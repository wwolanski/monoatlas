import { describe, expect, it } from "vitest";

import { untouchedSeedTemplateRule } from "#src/features/rules/domain/registry/project/untouched-seed-template.js";

describe("untouched starter template rule", () => {
  it("keeps exact-template recognition and real tracked scope explicit", () => {
    expect(untouchedSeedTemplateRule).toMatchObject({
      code: "DEAD-006",
      family: "DEAD",
      subject: "file-presence",
      capability: "project.dead-code.seed-templates",
      certainty: "deterministic",
      defaultSeverity: "warning",
      configuration: { inputs: [
        { path: "architecture.referenceNodes[]", role: "resolved-template" },
        { path: "repository-selection.trackedPaths", role: "tracked-inventory" },
      ] },
      executors: [{ provider: "monoatlas", integration: "native", rule: "reference-structure",
        file: "src/features/analysis/infrastructure/checks/reference-structure.js" }],
    });
  });
});
