import { describe, it } from "vitest";

import { genericTypesFileName } from "#src/domain/rules/registry/types/generic-types-file-name.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("TYPE-006 genericTypesFileName", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(genericTypesFileName, {
      code: "TYPE-006",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "local/no-types-types-file",
          file: "src/infrastructure/eslint/rules/types/no-types-types-file.js",
        },
      ],
    });
  });
});

