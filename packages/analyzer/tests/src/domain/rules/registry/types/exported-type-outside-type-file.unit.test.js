import { describe, it } from "vitest";

import { exportedTypeOutsideTypeFile } from "#src/domain/rules/registry/types/exported-type-outside-type-file.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-001 exportedTypeOutsideTypeFile", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(exportedTypeOutsideTypeFile, {
      code: "TYPE-001",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "repository-check",
          rule: "type-locality",
          file: "src/infrastructure/repository/type-locality.mjs",
        },
      ],
    });
  });
});

