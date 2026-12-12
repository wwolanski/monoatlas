import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/features/rules/domain/registry/architecture/index.js";

describe("UI hook placement registry entry", () => {
  it("publishes PLACEMENT-001 with its registered executor and actionable guidance", () => {
    expect(architectureMessages.uiHookPlacement).toMatchObject({
      code: "PLACEMENT-001",
      certainty: "deterministic",
      executors: [{
        provider: "monoatlas",
        integration: "custom-eslint-rule",
        rule: "local/ui-hook-placement",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/rules/architecture/ui-hook-placement.js",
      }],
      fix: expect.stringContaining("ui/hooks directory"),
    });
  });
});
