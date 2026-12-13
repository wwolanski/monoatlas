import { describe, it } from "vitest";

import { unusedFiles } from "#src/features/rules/domain/registry/project/unused-files.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("DEAD-001 unusedFiles", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(unusedFiles, {
      code: "DEAD-001",
      provider: "knip",
      certainty: "static-approximation",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "knip",
          integration: "cli",
          rule: "files",
        },
      ],
    });
  });
});

