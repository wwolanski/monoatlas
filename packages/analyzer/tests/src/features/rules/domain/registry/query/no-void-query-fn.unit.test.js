import { describe, expect, it } from "vitest";

import { noVoidQueryFn } from "#src/features/rules/domain/registry/query/no-void-query-fn.js";
import { expectRegistryRule } from "#tests/support/registry-rule.js";

describe("QUERY-006 defined query data", () => {
  it("maps to the official rule and separates readable query data from writes", () => {
    expectRegistryRule(noVoidQueryFn, {
      code: "QUERY-006",
      provider: "@tanstack/eslint-plugin-query",
      certainty: "deterministic",
      defaultSeverity: "error",
      executors: [{
        provider: "@tanstack/eslint-plugin-query",
        integration: "eslint-plugin",
        rule: "@tanstack/query/no-void-query-fn",
        file: "src/features/analysis/infrastructure/adapters/out/eslint/query-eslint-config.js",
      }],
    });
    expect(noVoidQueryFn.fix).toMatch(/return the fetched or computed data/i);
    expect(noVoidQueryFn.fix).toMatch(/use mutations for writes/i);
    expect(noVoidQueryFn.fix).toMatch(/explicit value such as null/i);
  });
});
