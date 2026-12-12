import { describe, expect, it } from "vitest";

import { noRestDestructuring } from "#src/features/rules/domain/registry/query/no-rest-destructuring.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-002 tracked query properties", () => {
  it("maps to the official rule and directs callers to select only used properties", () => {
    expectRegistryRule(noRestDestructuring, {
      code: "QUERY-002",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "warning",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/no-rest-destructuring",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(noRestDestructuring.fix).toMatch(/destructure only the result properties/i);
    expect(noRestDestructuring.fix).toMatch(/select option/i);
  });
});
