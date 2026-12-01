import { describe, it } from "vitest";

import { fileLines } from "#src/domain/rules/registry/quality/file-lines.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUALITY-001 fileLines", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(fileLines, {
      code: "QUALITY-001",
      provider: "repoatlas",
      certainty: "heuristic",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "repoatlas",
          integration: "native",
          rule: "file-lines",
        },
      ],
    });
  });
});

