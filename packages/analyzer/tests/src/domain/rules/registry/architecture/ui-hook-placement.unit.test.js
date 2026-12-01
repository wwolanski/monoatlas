import { describe, expect, it } from "vitest";

import { architectureMessages } from "#src/domain/rules/registry/architecture/index.js";

describe("UI hook placement registry entry", () => {
  it("publishes PLACEMENT-001 with its registered executor and actionable guidance", () => {
    expect(architectureMessages.uiHookPlacement).toMatchObject({
      code: "PLACEMENT-001",
      certainty: "deterministic",
      executors: [{
        provider: "repoatlas",
        integration: "custom-eslint-rule",
        rule: "local/ui-hook-placement",
        file: "src/infrastructure/eslint/rules/architecture/ui-hook-placement.js",
      }],
      fix: expect.stringContaining("ui/hooks directory"),
    });
  });
});
