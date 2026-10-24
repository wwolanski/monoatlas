import { describe, expect, it } from "vitest";

import { missingExtension } from "@/domain/rules/registry/relative-imports/missing-extension.js";
import { expectRegistryRule } from "@tests/support/registry-rule.js";

describe("IMPORT-001 missingExtension", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(missingExtension, {
      code: "IMPORT-001",
      provider: "repoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "repoatlas",
          integration: "custom-eslint-rule",
          rule: "relative-import-extension/require-extension",
          file: "src/infrastructure/eslint/rules/relative-imports/relative-import-extension.js",
        },
      ],
    });

    expect(missingExtension).toMatchObject({
      summary: "Local module specifier must include its emitted file extension.",
      configuration: {
        optionsSchema: {
          properties: {
            extensionMap: expect.objectContaining({
              type: "object",
              minProperties: 1,
            }),
            assetExtensions: { const: "preserve" },
          },
        },
      },
    });
  });
});
