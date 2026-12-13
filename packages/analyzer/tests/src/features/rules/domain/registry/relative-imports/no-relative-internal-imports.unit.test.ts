import { describe, expect, it } from "vitest";

import { noRelativeInternalImports } from "#src/features/rules/domain/registry/relative-imports/no-relative-internal-imports.js";

describe("IMPORT-002 no relative internal imports", () => {
  it("publishes deterministic custom ESLint metadata", () => {
    expect(noRelativeInternalImports).toMatchObject({
      code: "IMPORT-002",
      capability: "code.imports.canonical-internal-alias",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [
        {
          provider: "monoatlas",
          integration: "custom-eslint-rule",
          rule: "internal-import-alias/no-relative-imports",
        },
      ],
    });

    expect(
      noRelativeInternalImports.configuration.optionsSchema.properties,
    ).toMatchObject({
      relativePolicy: {
        type: "string",
        enum: ["forbid-all", "allow-within-module"],
        default: "forbid-all",
      },
    });
  });
});
