import { describe, expect, it } from "vitest";

import { missingExtension } from "#src/features/rules/domain/registry/relative-imports/missing-extension.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("IMPORT-001 missingExtension", () => {
  it("keeps the stable registry identity and executor contract", () => {
    expectRegistryRule(missingExtension, {
      code: "IMPORT-001",
      provider: "monoatlas",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "relative-import-extension/require-extension",
          file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/relative-imports/relative-import-extension.js",
        },
      ],
    });

    expect(missingExtension).toMatchObject({
      summary: "A local code specifier must include its emitted extension unless its TypeScript project allows source extensions.",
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
