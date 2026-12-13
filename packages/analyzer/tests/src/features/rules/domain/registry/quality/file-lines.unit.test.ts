import { describe, it } from "vitest";

import { fileLines } from "#src/features/rules/domain/registry/quality/file-lines.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUALITY-001 fileLines", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(fileLines, {
      code: "QUALITY-001",
      provider: "monoatlas",
      certainty: "heuristic",
      defaultSeverity: "warning",
      executors: [
        {
          provider: "monoatlas",
          integration: "native",
          rule: "file-lines",
        },
      ],
    });
  });
});

